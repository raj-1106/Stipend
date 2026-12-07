import { BaseError, ContractFunctionRevertedError } from "viem";

const FRIENDLY: Record<string, string> = {
  NotOwner: "Only the vault owner can do this.",
  NotAgent: "Only the agent key can spend.",
  IsPaused: "The vault is paused.",
  ZeroAmount: "The amount must be above zero.",
  MemoTooLong: "The memo is longer than 256 bytes.",
  PolicyUnavailable: "The policy circuit did not answer correctly, so nothing was sent.",
  BadParams: "One of the values is not allowed. Check the caps and addresses.",
  NoSuchHeld: "That held spend no longer exists.",
  HeldExpired: "That held spend expired. Ask the agent to send it again.",
  NotAllowedNow: "This spend no longer passes the limits, so it cannot be approved.",
  TransferFailed: "The transfer failed, so nothing moved.",
  NothingPending: "There is no change waiting.",
  AlreadyPending: "A change is already waiting. Cancel it first.",
  TooEarly: "The delay has not passed yet.",
  NotPaused: "The vault is not paused.",
};

/** Turns a viem error into one plain sentence for the user. */
export function explainError(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = revert?.data?.errorName;
    if (name && FRIENDLY[name]) return FRIENDLY[name];
    const text = `${e.shortMessage} ${e.message}`;
    if (/user rejected|rejected the request|denied transaction/i.test(text)) return "You rejected the request in your wallet.";
    return e.shortMessage || e.message;
  }
  return e instanceof Error ? e.message : String(e);
}
