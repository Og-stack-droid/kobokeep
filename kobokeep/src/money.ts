export const money = (k: number) => '₦' + (k / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })
