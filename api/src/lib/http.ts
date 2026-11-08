import { z } from "zod";

/// Shape of every error the API returns, so clients (web and mobile) can parse
/// failures uniformly.
export const errorSchema = z.object({
  error: z.string(),
  message: z.string(),
});

export const idParam = z.object({ id: z.string().uuid() });
