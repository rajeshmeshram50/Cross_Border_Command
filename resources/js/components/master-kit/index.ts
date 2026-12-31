/**
 * Master Kit: shared building blocks for master / list screens (opt-in via imports).
 * Classes are prefixed "mk-", CSS variables "--mk-".
 */
export { MasterPage, MasterHeader, MasterHeaderButton, useMasterPageLock } from './MasterHeader';
export type { MasterHeaderProps, MasterBrief, MasterStep } from './MasterHeader';
export { MasterToolbar, MasterToolbarTitle, MasterTabs, MasterSubTabs, MasterFilterButton, MasterSearch } from './MasterToolbar';
export type { MasterTab } from './MasterToolbar';
export { MasterPanel, MasterTable, MasterScrollArea, MasterListEmpty, MasterListEmptyAction, MasterDays, MasterDay, MasterDayEvent } from './MasterTable';
export type { MasterColumn } from './MasterTable';
export {
  MkSr, MkCode, MkCodeChip, MkTwoLine, MkTotal, MkTag, MkStars, MkSubLine, MkSubLines, MkStack, MkId, MkRow, MkPill, MkBadge,
  MkEntity, MkPlace, MkPerson, MkClip, MkLoc, MkDash, MkLine, MkLineSep, MkCount, MkSpin, MkMeter, MkSwitch, MkActions, MkAction, MkTextButton, MkFile, MkFileAction, MkItem,
} from './MasterCells';
export type { MkTone } from './MasterCells';
export { default as TableFooter } from '../ui/TableFooter';
export { MasterMapPopup, MasterMapCard, MasterMapFrame } from './MasterMapPopup';
export { MasterFilterDrawer, MasterFilterMultiField, MasterFilterAppliedStrip } from './MasterFilterDrawer';
export type { MasterFilterValue, MasterFilterOption, MasterFilterField, MasterFilterGroup, MasterQuickFilter } from './MasterFilterDrawer';
export { MasterPopup, MasterPopupHeader, MasterPopupHeadButton, MasterPopupRefs, MasterPopupFacts, MasterPopupButton, MasterPopupFooter, MasterPopupNote, MasterRequiredMark, MasterPopupCard, MasterPopupTable, MasterPopupSearch, MasterPopupCount, MasterPopupAction, MasterPopupTableBox, MasterChoices, MasterChoice, MasterGateCards, MasterGateCard, MasterGateStep, MasterPopupEmpty, MasterPopupInfo, MasterPopupInfoItem, MasterTimeline, MasterTimelineItem } from './MasterPopup';
export { MasterFormGrid, MasterField, MasterFieldSkeleton, MasterInput, MasterFieldNote, MasterAutoInput, MasterTextarea, MasterSelectField, MasterPriceInput, MasterDateField, MasterFile } from './MasterField';
export {
  MasterViewDrawer, MasterViewPanel, MasterViewItem, MasterViewChips, MasterViewChip, MasterViewMore,
  MasterViewStatus, MasterViewContact, MasterViewButton,
} from './MasterViewDrawer';
export type { MasterViewTab } from './MasterViewDrawer';
export type { MasterPopupSize } from './MasterPopup';
export { MasterPicker, MasterRadioList } from './MasterPicker';
export { MasterGstPicker } from './MasterGstPicker';
export type { MasterGstRate } from './MasterGstPicker';
export { MasterOriginCards, MasterOriginCard } from './MasterOrigin';
export { MasterStages, MasterStagesSkeleton } from './MasterStages';
export { MasterPrevSummary, MasterPrevStage, MasterPrevGroup, MasterPrevCell, MasterReferenceCard } from './MasterPrevSummary';
export { MasterFormOverlay, MasterFormBox, MasterFormBody, MasterFormWait, useMasterFormLock } from './MasterForm';
export type { MasterStageItem } from './MasterStages';
export type { MasterPickOption, MasterRadioOption } from './MasterPicker';
export { MasterIcon } from './MasterIcon';
export type { MasterIconFn, MasterIconName } from './MasterIcon';
export {
  MasterSegment, MasterPeriod, MasterValueTiles, MasterSlider, MasterMiniLabel, MasterSwitchRow, MasterCheck, MasterCheckTiles, MasterCheckTile, MasterCodeInput,
  MasterIconButton, MasterInputActions, MasterActionGroup, MasterInputAction, MasterCopyBar, MasterFilterChips, MasterFilterChip, MasterMore, MasterMonthField,
} from './MasterControls';
export type { MasterSegmentOption, MasterPeriodValue } from './MasterControls';
export { MasterDropzone, MasterFileList, MasterFileRow } from './MasterFiles';
export { MasterDetails, MasterDetail, MasterDetailText, MasterDetailNote, MasterSecretBox, MasterPersonLine } from './MasterDetails';
export {
  MasterKpi, MasterBanner, MasterBannerButton, MasterScoreRing, MasterTypeTiles, MasterTypeTile, MasterSideNav, MasterGroupCard, MasterGroupChip, MasterFilterBar,
} from './MasterTiles';
export type { MasterKpiTone, MasterSideNavItem } from './MasterTiles';
