import {useQuery} from '@tanstack/react-query';
import {useAuth} from '../lib/AuthContext';
import {useStaffAccess} from '../lib/staff-access';
import {authenticatedGateway} from '../lib/auth.api';
import {referenceIds,mergeDisplayData,type DisplayData} from './readable-reference-policy';
export {displayName,displayPatient,displayVisit} from './readable-reference-policy';
const specs={billingPayments:['/billing/display-references/payments','bil.invoice.read'],billingRefunds:['/billing/display-references/refunds','bil.invoice.read'],billingDiscounts:['/billing/display-references/discounts','bil.invoice.read'],visits:['/access/reception/visits/display-references','vis.visit.read'],tasks:['/diagnostics/display-references/tasks','dia.order.read'],orders:['/diagnostics/display-references/orders','dia.order.read'],shifts:['/diagnostics/display-references/shifts','dia.catalog.read'],reservations:['/pharmacy/display-references/reservations','pha.reservation.read'],lots:['/pharmacy/display-references/lots','pha.inventory.read'],receipts:['/pharmacy/display-references/receipts','pha.inventory.read'],issues:['/pharmacy/display-references/issues','pha.inventory.read'],movements:['/pharmacy/display-references/movements','pha.inventory.read']} as const;
export type ReferenceKind=keyof typeof specs;
export function useDisplayReferences(kind:ReferenceKind,values:readonly unknown[],active=true){
 const {session}=useAuth(),access=useStaffAccess(),account=session.status==='authenticated'?session.account.accountId:null;
 const ids=referenceIds(values),[path,permission]=specs[kind],enabled=active&&!!account&&access.ready&&!access.failed&&access.can(permission)&&ids.length>0;
 const q=useQuery({queryKey:['readable-references',account,access.staffId,kind,ids],enabled,retry:false,staleTime:15000,gcTime:60000,refetchInterval:30000,refetchOnWindowFocus:'always',queryFn:async({signal})=>{const parts:DisplayData[]=[];for(let i=0;i<ids.length;i+=100){const r=await authenticatedGateway.post<{data:DisplayData}>(path,{ids:ids.slice(i,i+100)},{signal});parts.push(r.data.data);}return mergeDisplayData(parts);}});
 return enabled&&q.isSuccess&&!q.isError?q.data:undefined;
}
