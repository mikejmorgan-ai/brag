import { z } from "zod";
import { uuid } from "./domain.ts";

export const FUNDING_STAGES = { idea: "Idea or prototype", pre_revenue: "Launched, no revenue yet", revenue: "Earning revenue", scaling: "Growing revenue" } as const;
export const fundingSubmission = z.object({
  renderId: uuid,
  companyName: z.string().trim().min(1, "Enter your company name").max(160),
  website: z.url({ protocol: /^https?$/, message: "Enter a full web address" }).max(2048),
  contactName: z.string().trim().min(1, "Enter your name").max(120),
  contactEmail: z.email("Enter a valid email address").max(320),
  stage: z.enum(Object.keys(FUNDING_STAGES) as [keyof typeof FUNDING_STAGES, ...(keyof typeof FUNDING_STAGES)[]]),
  note: z.string().trim().max(2000),
  consent: z.literal(true, { message: "Confirm that we may view this video" }),
});
export type FundingSubmission = z.infer<typeof fundingSubmission>;
