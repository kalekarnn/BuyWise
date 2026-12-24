import type {SidePanelSection} from '@/src/types/comparison';

interface SectionNavProps {
  activeSection: SidePanelSection;
  onChange: (section: SidePanelSection) => void;
  productCount: number;
  selectedCount: number;
  hasComparison: boolean;
}

export function SectionNav({
  activeSection,
  onChange,
  productCount,
  selectedCount,
  hasComparison,
}: SectionNavProps) {
  const tabs: Array<{
    id: SidePanelSection;
    label: string;
    meta?: string;
  }> = [
    {
      id: 'products',
      label: 'Products',
      meta: productCount > 0 ? `${selectedCount}/${productCount}` : undefined,
    },
    {
      id: 'activity',
      label: 'Agent Activity',
    },
    {
      id: 'recommendation',
      label: 'Recommendation',
      meta: hasComparison ? 'Ready' : undefined,
    },
  ];

  return (
    <nav
      aria-label="Side panel sections"
      className="flex items-center gap-1 rounded-lg bg-[#0D1628] p-1 border border-[#1E2F4F]"
      role="tablist"
    >
      {tabs.map((tab) => {
        const isActive = activeSection === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-[12px] font-medium transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF] focus-visible:ring-offset-1 focus-visible:ring-offset-[#0D1628] ${
              isActive
                ? 'bg-[#16233D] text-[#E6EDF7]'
                : 'text-[#8EA0B8] hover:text-[#D5E0EE] hover:bg-[#111C32]'
            }`}
          >
            <span className="truncate">{tab.label}</span>
            {tab.meta ? (
              <span
                className={`font-mono text-[11px] tabular-nums shrink-0 ${
                  isActive ? 'text-[#2DD4BF]' : 'text-[#6D819C]'
                }`}
              >
                {tab.meta}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
