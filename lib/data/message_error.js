// A value a message can't do without (a coupon code, say). dispatch() stores `reason` on the delivery, so the
// report says why that person got nothing. Any other error means our side had trouble and the send is retried.
export class MessageValueError extends Error {
  constructor(reason, { temporary = false } = {}) {
    super(reason);
    this.name = "MessageValueError";
    this.reason = reason;
    this.temporary = temporary;
  }
}
