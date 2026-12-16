/* Lead Acknowledgement opened from the Master Control Center (/master/lead-ack).
   Loads the Master list stylesheets here, so the Sales Matrix page
   (/sales/lead-ack-master, the same component in violet) does not get them. */
import SalesLeadAckMaster from '../sales/core-masters/lead-ack/SalesLeadAckMaster';
import '../../../css/master.css';
import '../p2p/p2p-common.css';
import '../p2p/purchase-management/order/po-list/order.css';
import '../inventory-management/warehouse/warehouse-master.css';

export default function LeadAckMaster() {
  return <SalesLeadAckMaster variant="teal" />;
}
