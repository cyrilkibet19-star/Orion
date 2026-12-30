// Payment channel rules shared by the server (validation) and the UI (instructions).
// Admins set up any of these per venue (or an organisation default) and choose which ones families see:
//   - till    : Lipa na M-Pesa "Buy Goods and Services" Till Number (one field, nothing else)
//   - paybill : Lipa na M-Pesa "Paybill" Business Number + account number
//   - send_money : M-Pesa to a phone number
//   - bank    : bank transfer
// Pool/venue charges are never collected through these channels (they are paid at the venue).

export type ChannelType = 'till' | 'paybill' | 'send_money' | 'bank';
export const CHANNEL_TYPES: ChannelType[] = ['till', 'paybill', 'send_money', 'bank'];

export interface PaymentChannelInput {
  channelType?: unknown;
  shortcode?: unknown;
  accountNumber?: unknown;
  bankName?: unknown;
  displayName?: unknown;
  instructions?: unknown;
}

export interface PaymentChannelView {
  channelType: ChannelType;
  shortcode: string;
  /** Paybill only. Blank means each family uses its own Orion account code. */
  accountNumber?: string;
  bankName?: string;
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

const NUMBER: Record<ChannelType, [RegExp, string]> = {
  till: [/^\d{5,7}$/, 'The Till number must be 5 to 7 digits.'],
  paybill: [/^\d{5,7}$/, 'The Paybill number must be 5 to 7 digits.'],
  send_money: [/^0[17]\d{8}$/, 'Enter a phone number like 0712345678.'],
  bank: [/^\d{5,20}$/, 'The bank account number must be 5 to 20 digits.'],
};

export function validatePaymentChannel(input: PaymentChannelInput): { errors: string[]; value?: PaymentChannelView } {
  const errors: string[] = [];
  const type = input.channelType as ChannelType;
  if (!CHANNEL_TYPES.includes(type)) return { errors: ['Choose Till, Paybill, Send Money or bank.'] };
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const shortcode = String(input.shortcode ?? '').trim();
  if (!NUMBER[type][0].test(shortcode)) errors.push(NUMBER[type][1]);
  const accountNumber = type === 'paybill' ? str(input.accountNumber) : '';
  if (accountNumber && !/^[A-Za-z0-9 ._-]{1,20}$/.test(accountNumber)) errors.push('Account number can be up to 20 letters and digits.');
  // A Till is a single number: anything else sent with it is ignored.
  const displayName = type === 'till' ? '' : str(input.displayName);
  if (displayName.length > 80) errors.push('Name must be 80 characters or fewer.');
  // Families check this name before they send money, so these two cannot be saved without it.
  if ((type === 'send_money' || type === 'bank') && displayName.length < 3) errors.push('Enter the name the account is registered to.');
  const bankName = type === 'bank' ? str(input.bankName) : '';
  if (type === 'bank' && (bankName.length < 2 || bankName.length > 80)) errors.push('Enter the bank and branch.');
  const instructions = type === 'till' ? '' : str(input.instructions);
  if (instructions.length > 500) errors.push('Extra instructions must be 500 characters or fewer.');
  return errors.length > 0 ? { errors } : { errors, value: { channelType: type, shortcode, accountNumber, bankName, displayName, instructions } };
}

export function channelLabel(type: ChannelType): string {
  return { till: 'Till', paybill: 'Paybill', send_money: 'Send Money', bank: 'Bank transfer' }[type];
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
  if (channel.channelType === 'send_money') {
    return {
      title: 'Pay with M-Pesa Send Money',
      fields: [{ key: 'phone', label: 'Phone number', value: channel.shortcode, copy: true }, { key: 'name', label: 'Registered name', value: channel.displayName, copy: false }],
      steps: ['Open M-Pesa and choose Send Money.', `Enter ${channel.shortcode} and the amount.`, `Check that the name shown is ${channel.displayName}. If it is different, stop and call Orion.`, 'Enter your M-Pesa PIN.', `Then submit the M-Pesa confirmation code on this page so we can match the payment to account ${accountCode}.`],
      requiresAccountReference: false,
      note: 'Always submit your confirmation code below so the payment is matched to your account.',
    };
  }
  if (channel.channelType === 'bank') {
    return {
      title: 'Pay by bank transfer',
      fields: [
        { key: 'bank', label: 'Bank', value: channel.bankName ?? '', copy: false }, { key: 'accountName', label: 'Account name', value: channel.displayName, copy: true },
        { key: 'bankAccount', label: 'Account number', value: channel.shortcode, copy: true }, { key: 'reference', label: 'Reference', value: accountCode, copy: true },
      ],
      steps: ['Send the amount from your bank app or branch.', `Use ${accountCode} as the payment reference.`, 'Then submit the bank transaction reference on this page. Bank payments can take a day to confirm.'],
      requiresAccountReference: true,
      note: 'Always submit the bank reference below so the payment is matched to your account.',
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
