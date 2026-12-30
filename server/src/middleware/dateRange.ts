import type { NextFunction, Request, Response } from 'express';
import { type DateRange, parseDateRange, runWithDateRange } from '../git/dateRange.js';

/**
 * Applies the query parameters "since" and "until" to every analysis that the request starts
 */
export function dateRange(req: Request<any>, res: Response, next: NextFunction): void {
  let range: DateRange;
  try {
    range = parseDateRange(req.query);
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
    return;
  }
  runWithDateRange(range, () => next());
}
