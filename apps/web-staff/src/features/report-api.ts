import { authenticatedGateway } from '../lib/auth.api';
import { parseCashflow,type ReportRange,type CashflowReport } from './report-policy';
export async function getCashflow(range:ReportRange,signal?:AbortSignal):Promise<CashflowReport>{
  const response=await authenticatedGateway.get<unknown>('/billing/reports/cashflow',{params:{from:range.from,to:range.to},signal});
  return parseCashflow(response.data,range);
}
