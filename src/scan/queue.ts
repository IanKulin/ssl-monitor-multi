// Scan queue interface. Stage 9 provides the real implementation.
export type Priority = "user" | "scheduled";

export interface ScanQueue {
  enqueueSiteCheck(userId: string, siteId: string, priority: Priority): void;
  enqueueFullScan(userId: string, priority: Priority): void;
  isChecking(userId: string): boolean;
  depth(): number;
}

export const noopQueue: ScanQueue = {
  enqueueSiteCheck() {},
  enqueueFullScan() {},
  isChecking: () => false,
  depth: () => 0,
};
