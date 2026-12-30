import React from 'react';
import { Link } from 'react-router-dom';
import { Absences } from '../../components/Absences';
import { PlanManager } from '../../components/TrainingDays';

export default function ParentTraining() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Training days</h1>
        <p className="mt-1 text-sm text-slate-600">Pick, change or renew each swimmer's days. Charges go to your <Link to="/parent/payments" className="font-semibold text-[#0284C7]">balance</Link>.</p>
      </div>
      <PlanManager base="/api/parent" />
      <Absences base="/api/parent" />
    </div>
  );
}
