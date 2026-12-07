/**
 * Master Kit: shared, Figma-exact building blocks for master / list screens.
 * Opt-in only: a screen changes only when it imports from here.
 * All class names start with "mk-" and all CSS variables with "--mk-".
 */
export { MasterPage, MasterHeader, MasterHeaderButton } from './MasterHeader';
export type { MasterHeaderProps, MasterBrief, MasterStep } from './MasterHeader';
export { MasterToolbar, MasterTabs, MasterSubTabs, MasterFilterButton, MasterSearch } from './MasterToolbar';
export type { MasterTab } from './MasterToolbar';
export { MasterPanel, MasterTable, MasterListEmpty, MasterListEmptyAction } from './MasterTable';
export type { MasterColumn } from './MasterTable';
export {
  MkSr, MkCode, MkCodeChip, MkTwoLine, MkTag, MkStack, MkId, MkRow, MkPill, MkBadge,
  MkEntity, MkPlace, MkPerson, MkClip, MkLoc, MkDash, MkLine, MkLineSep, MkCount, MkSwitch, MkActions, MkAction, MkFile,
} from './MasterCells';
export type { MkTone } from './MasterCells';
export { MasterPager } from './MasterPager';
export { MasterFilterDrawer } from './MasterFilterDrawer';
export type { MasterFilterValue, MasterFilterOption, MasterFilterField, MasterFilterGroup, MasterQuickFilter } from './MasterFilterDrawer';
export { MasterPopup, MasterPopupHeader, MasterPopupHeadButton, MasterPopupButton, MasterPopupFooter, MasterPopupNote, MasterRequiredMark, MasterPopupCard, MasterPopupTable, MasterPopupSearch, MasterPopupCount, MasterPopupAction, MasterPopupTableBox, MasterChoices, MasterChoice, MasterPopupEmpty, MasterPopupInfo, MasterPopupInfoItem } from './MasterPopup';
export { MasterFormGrid, MasterField, MasterInput, MasterFieldNote, MasterTextarea, MasterSelectField, MasterDateField, MasterFile } from './MasterField';
export {
  MasterViewDrawer, MasterViewPanel, MasterViewItem, MasterViewChips, MasterViewChip, MasterViewMore,
  MasterViewStatus, MasterViewContact, MasterViewButton,
} from './MasterViewDrawer';
export type { MasterViewTab } from './MasterViewDrawer';
export type { MasterPopupSize } from './MasterPopup';
export { MasterPicker, MasterRadioList } from './MasterPicker';
export { MasterOriginCards, MasterOriginCard } from './MasterOrigin';
export type { MasterPickOption, MasterRadioOption } from './MasterPicker';
