
import { authenticatedGateway } from "../lib/auth.api";

export interface GenerateAiProposalResult {
  proposalId: string;
  status: string;
  existing: boolean;
  solverStatus: string;
  assignments: number;
  sourceHash: string;
}

export async function generateAiProposal(
  serviceDate: string
): Promise<GenerateAiProposalResult> {
  const response = await authenticatedGateway.post<{
    data: GenerateAiProposalResult;
  }>(
    "/access/scheduling/ai/proposals/generate",
    { serviceDate },
    {
      timeout: 30000,
    }
  );

  return response.data.data;
}
