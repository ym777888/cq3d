/** 各彩种页面只处理选号，金额、期次和确认流程交由外层。 */
export type Choice = {
  label: string;
  play: string;
  choice: string;
  odds?: string;
  /** 目录展示价没有受注权限。 */
  displayOdds?: string;
};
export type PickerProps = {
  rates: Choice[];
  catalog?: Choice[];
  selected: string[];
  loading: boolean;
};
export type PickerEvents = { close: []; pick: [label: string] };
