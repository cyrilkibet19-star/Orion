import React from 'react';
import { ContactCard } from '../../components/ContactCard';
import { Title } from '../../components/ui';

export default function ParentContact() {
  return <div className="mx-auto max-w-xl space-y-4"><Title title="Contact us" text="For anything about training, payments, galas or your swimmers." /><ContactCard heading={false} /></div>;
}
