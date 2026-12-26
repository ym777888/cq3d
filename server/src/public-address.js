import ipaddr from "ipaddr.js";

/** 出站仅连接已核验的公网地址，不使用代理、二次 DNS 解析或重定向。 */
export function publicAddress(address) {
  const ip = ipaddr.process(address);
  if (ip.range() !== "unicast") return false;
  if (ip.kind() === "ipv6")
    return (
      ip.match(ipaddr.parse("2000::"), 3) &&
      !ip.match(ipaddr.parse("2001::"), 23)
    );
  return !ip.match(ipaddr.parse("192.0.0.0"), 24);
}
