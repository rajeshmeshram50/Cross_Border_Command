// "+" quick-add masters from the Add Product popup, in the Master page's own
// teal Add form. Lazy-loaded so the master CSS only arrives when a "+" is used.
import '../../../../../css/master.css';
import '../../p2p-common.css';
import '../../../inventory-management/warehouse/warehouse-master.css';
import { MasterRecordModal } from '../../../master/MasterRecordModal';

export default function ProductQuickAdd(props: Omit<Parameters<typeof MasterRecordModal>[0], 'variant'>) {
  return <MasterRecordModal {...props} variant="teal" />;
}
