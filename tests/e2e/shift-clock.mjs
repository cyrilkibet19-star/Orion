// Tests only: moves the clock forward by TEST_DAYS days, so month-end and mid-month rules can both be checked.
const by = Number(process.env.TEST_DAYS ?? 0) * 86_400_000;
if (by) {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...a) { if (a.length === 0) super(Real.now() + by); else super(...a); }
    static now() { return Real.now() + by; }
  };
}
