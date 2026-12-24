const short = (address) => `${address.slice(0, 8)}…${address.slice(-4)}`;
const key = (a) => `${a.token}:${a.spender}`;

export function formatAmount(amount, decimals) {
  if (amount === null) return 'unknown';
  const base = 10n ** BigInt(decimals);
  const fraction = (amount % base).toString().padStart(decimals, '0').slice(0, 4).replace(/0+$/, '');
  if (amount > 0n && amount < base / 10_000n) return '<0.0001';
  return `${amount / base}${fraction ? `.${fraction}` : ''}`;
}

export function describe(a) {
  const who = a.name ?? `unknown contract ${short(a.spender)}`;
  const limit = a.unlimited ? 'any amount' : `up to ${formatAmount(a.amount, a.decimals)}`;
  return `${who} can spend ${limit} of ${a.token}`;
}

export function level(a) {
  if (a.name === null) return 'high';
  if (a.unlimited !== false) return a.atRisk === 0n ? 'medium' : 'high';
  return 'low';
}

/** What changed since the previous scan. With no previous scan, reports what is already open. */
export function compare(previous, current) {
  const alerts = [];
  const before = new Map((previous?.approvals ?? []).map((a) => [key(a), a]));
  const now = new Set(current.approvals.map(key));
  for (const a of current.approvals) {
    const old = before.get(key(a));
    if (!old) alerts.push({ level: level(a), text: `${previous ? 'New approval' : 'Open approval'}: ${describe(a)}` });
    else if (a.amount > old.amount) alerts.push({ level: level(a), text: `Approval raised: ${describe(a)}` });
  }
  for (const [id, old] of before) {
    // A failed read is not a revoke.
    if (!now.has(id) && !current.unread.includes(`${old.token} allowance`)) {
      alerts.push({ level: 'low', text: `Approval closed: ${old.name ?? short(old.spender)} for ${old.token}` });
    }
  }
  for (const b of current.balances) {
    const old = previous?.balances.find((x) => x.symbol === b.symbol);
    if (old && old.amount !== null && b.amount !== null && b.amount < old.amount) {
      alerts.push({ level: 'medium', text: `${b.symbol} went down by ${formatAmount(old.amount - b.amount, b.decimals)}` });
    }
  }
  const unread = current.unread.filter((item) => !previous?.unread.includes(item)); // say it once, the page keeps showing it
  if (unread.length) alerts.push({ level: 'medium', text: `Could not read: ${unread.join(', ')}` });
  return alerts;
}
