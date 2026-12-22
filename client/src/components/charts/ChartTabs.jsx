/** Small segmented control for switching the chart shown inside a card. */
export function ChartTabs({ tabs, value, onChange, label = 'Chart' }) {
  return (
    <div role="tablist" aria-label={label} className="mb-3 flex gap-1 rounded-xl bg-slate-800/50 p-1">
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
              active ? 'bg-slate-900 text-slate-100 shadow-sm' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
