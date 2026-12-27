// The back office's own controls (W2-12, D-127). Back-office screens use these, not packages/ui's Button, Input,
// TextField, Checkbox, DialogActions or table pieces (W2-45; a lint rule says so): they are composed from packages/ui without editing it,
// so the POS keeps its look (owner, 2026-11-27).
export { ActionBar } from './ActionBar';
export { Button, buttonClass, type ButtonVariant } from './Button';
export { Checkbox } from './Checkbox';
export { FIELD_BOX, FIELD_LABEL, FieldNote, REQUIRED, TextBox, TextInput } from './Field';
export { ConfirmDialog, FormDialog, type DialogSize } from './FormDialog';
export { IconButton } from './IconButton';
export { ListToolbar } from './ListToolbar';
export { pageList, Pagination } from './Pagination';
export {
  BusyBar,
  FieldsSkeleton,
  FormWait,
  ListLoad,
  LoadError,
  LoadingNote,
  RecordWait,
  Skeleton,
  TableSkeleton,
  UpdatingNote,
} from './Loading';
export {
  LOAD_MIN_MS,
  LOAD_WAIT_MS,
  isMissing,
  loadState,
  useHeld,
  useLoad,
  useShown,
  type Load,
  type LoadFailure,
  type LoadState,
} from './load';
export { ListPicker, type ListPickerAdd, type ListPickerOption } from './ListPicker';
export { DateBox, DateInput, parseDay, showDay, type DateBoxProps } from './DateInput';
export { formatDate, formatDateTime, formatTime, ShopDatesProvider, useDates, type ShopDates } from './dates';
export { notify, Toaster } from './notify';
export { ScreenGuard } from './ScreenGuard';
export { Switch } from './Switch';
export { SearchBox } from './SearchBox';
export { Select, type SelectOption } from './Select';
export {
  Table,
  TableActions,
  TableBody,
  TableBox,
  TableBoxTop,
  TableCell,
  TableCount,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from './Table';
export { useOneAtATime } from './useOneAtATime';
export { ACTIONS_END } from './head';
