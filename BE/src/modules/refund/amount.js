export const refundableAmount = ({ amount, totalAmount, overpaidRefunded = 0 }) =>
  Math.max(0, Math.min(Number(amount) - Number(overpaidRefunded), Number(totalAmount)));
