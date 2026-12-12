type ChargeRef={id:string;sourceType:string;sourceId:string;invoiceId:string|null};
type InvoiceRef={id:string;items:readonly {chargeId:string;sourceType:string;sourceId:string}[]};
/** Select clinical obligations before reading ledgers. Never hide mixed or cross-linked invoices. */
export function selectVisitFinancialScope<C extends ChargeRef,I extends InvoiceRef>(charges:readonly C[],invoices:readonly I[]){
 const fail=()=>{throw Error('VISIT_FINANCIAL_SCOPE_MISMATCH');};
 const byCharge=new Map(charges.map(c=>[c.id,c]));
 const byInvoice=new Map(invoices.map(i=>[i.id,i]));
 if(byCharge.size!==charges.length||byInvoice.size!==invoices.length)fail();
 const pharmacy=new Set<string>();
 for(const i of invoices){
  if(!i.items.length)fail();
  const drug=i.items.some(x=>x.sourceType==='DRUG');
  if(drug&&i.items.some(x=>x.sourceType!=='DRUG'||x.sourceId!==i.items[0]!.sourceId))fail();
  for(const item of i.items){const c=byCharge.get(item.chargeId);if(!c||c.sourceType!==item.sourceType||c.sourceId!==item.sourceId)fail();}
  if(drug)pharmacy.add(i.id);
 }
 for(const c of charges){
  if(c.invoiceId!==null&&(!byInvoice.has(c.invoiceId)||pharmacy.has(c.invoiceId)!==(c.sourceType==='DRUG')))fail();
 }
 return {charges:charges.filter(c=>c.sourceType!=='DRUG'),invoices:invoices.filter(i=>!pharmacy.has(i.id))};
}
