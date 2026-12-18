import { z } from "zod";
import { FeatureId } from "./feature.ts";
import { IsoDateTime, Sha256Hex } from "./primitives.ts";

/** The screenshots of one feature are at most this many; a page shows them next to its sections. */
export const MAX_SCREENSHOTS_PER_FEATURE = 4;
export const SCREENSHOT_CAPTION_MAX_LENGTH = 200;

/**
 * Where a screenshot lives under the wiki's output directory: `screenshots/<feature id>/<name>.png`.
 * One shape, so the reader can copy the directory and a hosted store can use the same key.
 */
export const ScreenshotFile = z
  .string()
  .regex(
    /^screenshots\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9][a-z0-9._-]*\.(?:png|jpg|webp)$/,
    "expected screenshots/<feature id>/<name>.png",
  );

/** One captured screenshot of the running app, tied to the feature whose page shows it. */
export const Screenshot = z.object({
  file: ScreenshotFile,
  /** Plain text, shown under the image. */
  caption: z.string().min(1).max(SCREENSHOT_CAPTION_MAX_LENGTH),
  /** The path and query of the page captured, on the sandboxed app (never a host). */
  route: z.string().min(1).max(300).startsWith("/"),
  width: z.int().positive(),
  height: z.int().positive(),
  sha256: Sha256Hex,
  capturedAt: IsoDateTime,
});
export type Screenshot = z.infer<typeof Screenshot>;

/** How a capture run ended: shots, or the reason the repository could not be run. */
export const CaptureStatus = z.enum(["captured", "not-runnable", "no-features-matched"]);
export type CaptureStatus = z.infer<typeof CaptureStatus>;

export const CaptureReport = z.object({
  status: CaptureStatus,
  /** Why, in a sentence; for `not-runnable` this is the reason that goes to the logs. */
  reason: z.string().min(1).max(500),
  stack: z.string().max(60).nullable().default(null),
  at: IsoDateTime,
});
export type CaptureReport = z.infer<typeof CaptureReport>;

/** What `screenshots.json` beside a wiki holds, and what the export carries. */
export const WikiScreenshots = z.object({
  report: CaptureReport,
  byFeature: z.record(FeatureId, z.array(Screenshot).max(MAX_SCREENSHOTS_PER_FEATURE)),
});
export type WikiScreenshots = z.infer<typeof WikiScreenshots>;
