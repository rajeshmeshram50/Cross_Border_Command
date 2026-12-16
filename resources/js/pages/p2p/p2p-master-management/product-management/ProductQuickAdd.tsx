// "+" quick-add masters for the Add Product popup; lazy-loaded so master CSS loads only when used.
import '../../../../../css/master.css';
import '../../p2p-common.css';
import '../../../inventory-management/warehouse/warehouse-master.css';
import { MasterRecordModal } from '../../../master/MasterRecordModal';

export default function ProductQuickAdd(props: Omit<Parameters<typeof MasterRecordModal>[0], 'variant'>) {
  return <MasterRecordModal {...props} variant="teal" className={['mk-qadd', props.className].filter(Boolean).join(' ')} />;
}
