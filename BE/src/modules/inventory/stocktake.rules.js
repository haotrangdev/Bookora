export function lineProblem({ type, counted, moved, diff, actual, reserved }) {
  if (actual < 0) return { code: 'NEGATIVE_AFTER', message: `Số đếm (${counted}) thấp hơn hàng đã xuất sau thời điểm đếm: tồn mới sẽ âm`, movedSince: moved };
  if (type === 'DAMAGE' && diff > 0) return { code: 'DAMAGE_INCREASE', message: 'Hư hỏng chỉ được làm giảm tồn kho' };
  if (actual < reserved) return { code: 'BELOW_RESERVED', message: `Tồn mới (${actual}) thấp hơn số đang giữ cho đơn hàng (${reserved})`, reserved };
  return null;
}

export const OFF_HAND_MOVEMENTS = "('RETURN_TO_WAREHOUSE','WRITE_OFF')";
