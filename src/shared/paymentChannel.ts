// Payment channel rules shared by the server (validation) and the UI (instructions).
// Orion collects tuition through ONE configurable M-Pesa channel per venue (or an organisation default):
//   - till    : Lipa na M-Pesa "Buy Goods and Services" Till Number (one field, nothing else)
//   - paybill : Lipa na M-Pesa "Paybill" Business Number + account number
// Pool/venue charges are never collected through these channels (they are paid at the venue).

export type ChannelType = 'till' | 'paybill';

export interface PaymentChannelInput {
  channelType?: unknown;
  shortcode?: unknown;
  accountNumber?: unknown;
  displayName?: unknown;
  instructions?: unknown;
}

export interface PaymentChannelView {
  channelType: ChannelType;
  shortcode: string;
  /** Paybill only. Blank means each family uses its own Orion account code. */
  accountNumber?: string;
  displayName: string;
  instructions: string;
}

export interface PaymentInstructions {
  title: string;
  fields: Array<{ key: string; label: string; value: string; copy: boolean }>;
  steps: string[];
  requiresAccountReference: boolean;
  note: string;
}

const SHORTCODE_RE = /^\d{5,7}$/;

export function validatePaymentChannel(input: PaymentChannelInput): { errors: string[]; value?: PaymentChannelView } {
  const errors: string[] = [];
  const type = input.channelType;
  if (type !== 'till' && type !== 'paybill') errors.push('Channel type must be "till" or "paybill".');
  const shortcode = typeof input.shortcode === 'string' ? input.shortcode.trim() : String(input.shortcode ?? '').trim();
  if (!SHORTCODE_RE.test(shortcode)) errors.push('Till / Paybill number must be 5 to 7 digits.');
  const accountNumber = type === 'paybill' && typeof input.accountNumber === 'string' ? input.accountNumber.trim() : '';
  if (accountNumber && !/^[A-Za-z0-9 ._-]{1,20}$/.test(accountNumber)) errors.push('Account number can be up to 20 letters and digits.');
  // A Till is a single number: anything else sent with it is ignored.
  const isTill = type === 'till';
  const displayName = !isTill && typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (displayName.length > 80) errors.push('Business name must be 80 characters or fewer.');
  const instructions = !isTill && typeof input.instructions === 'string' ? input.instructions.trim() : '';
  if (instructions.length > 500) errors.push('Extra instructions must be 500 characters or fewer.');
  if (errors.length > 0) return { errors };
  return {
    errors,
    value: { channelType: type as ChannelType, shortcode, accountNumber, displayName, instructions },
  };
}

export function channelLabel(type: ChannelType): string {
  return type === 'till' ? 'Till' : 'Paybill';
}

export function buildPaymentInstructions(channel: PaymentChannelView, accountCode: string): PaymentInstructions {
  const business = channel.displayName ? ` (shows as "${channel.displayName}")` : '';
  if (channel.channelType === 'till') {
    return {
      title: 'Pay with M-Pesa Buy Goods Till',
      fields: [{ key: 'till', label: 'Till Number', value: channel.shortcode, copy: true }],
      steps: [
        'Open M-Pesa and choose Lipa na M-Pesa.',
        'Choose Buy Goods and Services.',
        `Enter Till Number ${channel.shortcode}${business}.`,
        'Enter the amount shown on your invoice and your M-Pesa PIN.',
        `Then submit the M-Pesa confirmation code on this page so we can match the payment to account ${accountCode}.`,
      ],
      // A Till has no account-number field, so the family account code cannot be attached to the payment.
      requiresAccountReference: false,
      note: 'A Till does not take an account number. Always submit your M-Pesa confirmation code below so the payment is matched to your account.',
    };
  }
  const fixed = channel.accountNumber?.trim() ?? '';
  const account = fixed || accountCode;
  return {
    title: 'Pay with M-Pesa Paybill',
    fields: [
      { key: 'paybill', label: 'Business Number', value: channel.shortcode, copy: true },
      { key: 'account', label: 'Account Number', value: account, copy: true },
    ],
    steps: [
      'Open M-Pesa and choose Lipa na M-Pesa.',
      'Choose Paybill.',
      `Enter Business Number ${channel.shortcode}${business}.`,
      `Enter Account Number ${account}.`,
      'Enter the amount shown on your invoice and your M-Pesa PIN.',
      ...(fixed ? [`Then submit the M-Pesa confirmation code on this page so we can match the payment to account ${accountCode}.`] : []),
    ],
    requiresAccountReference: !fixed,
    note: fixed
      ? 'Every family uses this same account number. Always submit your M-Pesa confirmation code below so the payment is matched to you.'
      : 'Use your account number exactly as shown so the payment is matched automatically.',
  };
}
