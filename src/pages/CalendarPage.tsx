import CalendarBoard from '../components/CalendarBoard';

export default function CalendarPage() {
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">Training sessions, competitions, camps and closures across every venue, in one place.</p>
      <CalendarBoard />
    </div>
  );
}
