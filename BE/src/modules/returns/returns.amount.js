export const lineRefund = ({ unitPrice, quantity, orderQty, discountAllocated }) =>
  Number(unitPrice) * quantity - Math.floor((Number(discountAllocated) * quantity) / orderQty);

export const partialRefundAmount = (lines) => lines.reduce((sum, l) => sum + lineRefund(l), 0);

export const shippingRefund = ({ shippingFee, returnedQty, totalQty }) => Math.floor((Number(shippingFee) * returnedQty) / totalQty);

export const shipBackReimbursement = (fee, cap) => Math.max(0, Math.min(Number(fee) || 0, cap));
