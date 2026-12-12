import { z } from "zod";

export const puzzleMomentRoles = ["INTRODUCE", "DISCOVER", "HINT", "RESOLVE", "REWARD", "OUTCOME"] as const;
export const puzzleMomentsSchema = z
  .array(
    z
      .object({
        role: z.enum(puzzleMomentRoles),
        passageId: z.string().min(1).max(128),
      })
      .strict(),
  )
  .max(24);
