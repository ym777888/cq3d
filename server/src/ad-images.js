import sharp from "sharp";
import { activeSession, check, digest, rows } from "./core.js";

const maxBytes = 5 * 1024 * 1024;
const validId = /^[0-9a-f]{64}$/;

/** 只解码静态位图，重新编码去除元数据和附加内容，限制原始像素和数据库单包大小。 */
export async function uploadAdImage(pool, operator, image) {
  check(
    typeof image === "string" && image.length <= 4 * Math.ceil(maxBytes / 3),
    "图片不能超过 5 MB",
  );
  const bytes = Buffer.from(image, "base64");
  check(
    bytes.length <= maxBytes && bytes.toString("base64") === image,
    "图片数据无效",
  );
  const format = bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    ? "jpeg"
    : bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
      ? "png"
      : bytes.toString("latin1", 0, 4) === "RIFF" &&
          bytes.toString("latin1", 8, 12) === "WEBP"
        ? "webp"
        : "";
  check(format, "请选择 JPG、PNG 或 WebP 图片");
  let content;
  try {
    const input = sharp(bytes, {
      limitInputPixels: 24000000,
      failOn: "warning",
    });
    const meta = await input.metadata();
    check(meta.format === format && (meta.pages ?? 1) === 1, "请选择静态图片");
    content = await input
      .rotate()
      .resize(2400, 4800, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer();
  } catch (e) {
    if (e.http) throw e;
    check(false, "无法读取图片，请检查格式或将图片缩小至 2400 万像素以内");
  }
  check(content.length <= 3 * 1024 * 1024, "图片压缩后仍过大，请缩小后上传");
  const id = digest(content).toString("hex");
  await rows(
    pool,
    "INSERT INTO ad_images(id,content,operator_id) VALUES(?,?,?) ON DUPLICATE KEY UPDATE id=id",
    [id, content, operator],
  );
  return { src: "/api/ad-images/" + id + ".webp" };
}

/** 管理端编辑和预览草稿必须携带管理员页面凭据。预览数据不回写正文。 */
export async function previewAdImage(pool, id) {
  check(typeof id === "string" && validId.test(id), "图片编号无效");
  const [row] = await rows(pool, "SELECT content FROM ad_images WHERE id=?", [
    id,
  ]);
  check(row, "图片不存在", 404);
  return { image: row.content.toString("base64") };
}

/** 会员按需加载广告图片，撤回后不再允许通过旧地址读取未被其他已发布广告使用的图片。 */
export async function publishedAdImage(pool, id, session) {
  check(validId.test(id), "图片不存在", 404);
  const [row] = await rows(
    pool,
    `SELECT i.content FROM ad_images i WHERE i.id=?
    AND EXISTS (SELECT 1 FROM auth_sessions s JOIN members m ON m.id=s.member_id
      WHERE s.digest=? AND ${activeSession} AND m.state='active')
    AND EXISTS (SELECT 1 FROM announcements a WHERE a.category='ad' AND a.published_at<=UTC_TIMESTAMP(3)
      AND a.body LIKE '<!--cq3d:rich-->%' AND LOCATE(CONCAT('<img src="/api/ad-images/',i.id,'.webp">'),a.body)>0)`,
    [id, session],
  );
  check(row, "图片不存在", 404);
  return row.content;
}
