export interface DatabaseHealthPort {
  ping(): Promise<void>;
}
