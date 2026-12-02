import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  Info,
  MapPin,
  Moon,
  Search,
  Sun,
  Wind,
  X,
} from 'lucide-react';
import type { HealthResponse, PortfolioAtivoItem } from '../api/types';
import { getRiskStyle } from '../constants/colors';
import {
  addDaysIso,
  formatDateBr,
  formatShortDateBr,
  getWeekdayPtBr,
} from '../utils/dates';
import {
  filterPortfolioAtivos,
  type FonteFilter,
  type RegiaoFilter,
} from '../utils/filters';
import { formatPercent } from '../utils/format';
import {
  TIMELINE_HORIZON_COUNT,
  clampHorizonIndex,
  formatHorizonLabel,
} from '../utils/map';
import { parsePriceInput } from '../utils/storage';
import type { ThemeMode } from '../utils/theme';

export interface HeaderProps {
  health?: HealthResponse;
  ativos: readonly PortfolioAtivoItem[];
  horizonIndex: number;
  selectedPlantId: string | null;
  onSelectPlant: (idOns: string) => void;
  priceInputText: string;
  onPriceInputChange: (nextRaw: string) => void;
  onClearPrice: () => void;
  onOpenInfo: () => void;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  /* Optional unified top-bar controls (Option 3 Desktop layout) */
  showInlineControls?: boolean;
  datas?: readonly string[];
  ultimaData?: string;
  selectedDate?: string | null;
  onSelectDate?: (isoDate: string) => void;
  onSelectForecastDay?: (horizonIndex: number) => void;
  includeToday?: boolean;
  isDatasLoading?: boolean;
  fonteFilter?: FonteFilter;
  regiaoFilter?: RegiaoFilter;
  availableRegioes?: ReadonlyArray<{ code: string; label: string }>;
  onChangeFonte?: (fonte: FonteFilter) => void;
  onChangeRegiao?: (regiao: RegiaoFilter) => void;
  infoButtonRef?: RefObject<HTMLButtonElement | null>;
  priceInputRef?: RefObject<HTMLInputElement | null>;
}

const MAX_SEARCH_RESULTS = 10;

export function Header({
  health,
  ativos,
  horizonIndex,
  selectedPlantId,
  onSelectPlant,
  priceInputText,
  onPriceInputChange,
  onClearPrice,
  onOpenInfo,
  theme = 'light',
  onToggleTheme,
  showInlineControls = false,
  datas = [],
  ultimaData,
  selectedDate = null,
  onSelectDate,
  onSelectForecastDay,
  includeToday = false,
  isDatasLoading = false,
  fonteFilter = 'TODAS',
  regiaoFilter = 'TODAS',
  availableRegioes = [],
  onChangeFonte,
  onChangeRegiao,
  infoButtonRef,
  priceInputRef,
}: HeaderProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isRegionOpen, setIsRegionOpen] = useState(false);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const regionContainerRef = useRef<HTMLDivElement | null>(null);
  const calendarContainerRef = useRef<HTMLDivElement | null>(null);

  const forecastHorizonList = useMemo(
    () =>
      includeToday
        ? [0, 1, 2, 3, 4, 5, 6, 7]
        : Array.from({ length: TIMELINE_HORIZON_COUNT }, (_, i) => i + 1),
    [includeToday],
  );
  const safeHorizon = clampHorizonIndex(horizonIndex, forecastHorizonList.length);

  const matches = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      return [];
    }
    return filterPortfolioAtivos(ativos, { search: trimmed }).slice(
      0,
      MAX_SEARCH_RESULTS,
    );
  }, [ativos, searchQuery]);

  const showDropdown = isDropdownOpen && searchQuery.trim().length > 0;
  const activeOptionId =
    showDropdown && matches[highlightedIndex]
      ? `plant-option-${matches[highlightedIndex].ativo.id_ons}`
      : undefined;

  const isPriceInvalid =
    priceInputText.trim().length > 0 && parsePriceInput(priceInputText) === null;

  const baseLiveDate = ultimaData ?? datas[datas.length - 1] ?? '';
  const currentDateValue = selectedDate ?? baseLiveDate;
  const isReplayMode = Boolean(
    baseLiveDate && currentDateValue && currentDateValue !== baseLiveDate,
  );

  const upcomingForecastDays = useMemo(() => {
    if (!baseLiveDate) {
      return [];
    }
    return forecastHorizonList
      .map((horizonte, idx) => {
        const iso = addDaysIso(baseLiveDate, horizonte) ?? '';
        return {
          idx,
          horizonte,
          label: formatHorizonLabel(horizonte),
          iso,
          dateBr: iso ? formatDateBr(iso) : '',
          shortDateBr: iso ? formatShortDateBr(iso) : '',
          weekday: iso ? getWeekdayPtBr(iso) : '',
        };
      })
      .filter((d) => Boolean(d.iso));
  }, [baseLiveDate, forecastHorizonList]);

  const replayDates = useMemo(
    () => [...datas].reverse().filter((iso) => iso !== baseLiveDate),
    [datas, baseLiveDate],
  );
  const activeForecastDay = upcomingForecastDays[safeHorizon] ?? null;

  const activeRegionLabel = useMemo(() => {
    if (regiaoFilter === 'TODAS') {
      return 'Brasil (todas)';
    }
    return (
      availableRegioes.find((r) => r.code === regiaoFilter)?.label ??
      regiaoFilter
    );
  }, [regiaoFilter, availableRegioes]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(target)
      ) {
        setIsDropdownOpen(false);
      }
      if (
        regionContainerRef.current &&
        !regionContainerRef.current.contains(target)
      ) {
        setIsRegionOpen(false);
      }
      if (
        calendarContainerRef.current &&
        !calendarContainerRef.current.contains(target)
      ) {
        setIsCalendarOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handleSelectMatch = (item: PortfolioAtivoItem) => {
    setSearchQuery(item.ativo.nome);
    setIsDropdownOpen(false);
    setHighlightedIndex(0);
    onSelectPlant(item.ativo.id_ons);
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setIsDropdownOpen(false);
      return;
    }
    if (!showDropdown || matches.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % matches.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedIndex((prev) =>
        prev - 1 < 0 ? matches.length - 1 : prev - 1,
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = matches[highlightedIndex] ?? matches[0];
      if (target) {
        handleSelectMatch(target);
      }
    }
  };

  const segBtnClass = (active: boolean) =>
    `min-h-[36px] rounded-full px-3 text-xs font-semibold transition ${
      active
        ? 'bg-white text-slate-900 shadow-xs dark:bg-cyan-400/20 dark:text-cyan-200'
        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
    }`;

  return (
    <header className="glass-card relative z-30 rounded-2xl px-3 py-2 sm:px-3.5 sm:py-2">
      <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-nowrap">
        {/* Brand + DEMO badge */}
        <div className="flex items-center gap-2 shrink-0">
          <h1 className="flex items-center">
            <img
              src="/fullia-logo.png"
              alt="Fullia Energy"
              className="h-9 w-auto object-contain dark:hidden"
            />
            <img
              src="/fullia-logo-dark.png"
              alt="Fullia Energy"
              className="hidden h-9 w-auto object-contain dark:block"
            />
            <span className="sr-only">Fullia</span>
          </h1>
          {health?.fonte_dados === 'demo' && (
            <span
              className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-amber-800 uppercase dark:border-amber-400/50 dark:bg-amber-400/20 dark:text-amber-200"
              data-testid="demo-badge"
            >
              DADOS DEMO
            </span>
          )}
        </div>

        {/* Right actions: Theme Toggle + (optional Vento on standalone/non-inline) + Info */}
        <div className="flex items-center gap-1.5 lg:order-3 shrink-0">
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              aria-pressed={theme === 'dark'}
              aria-label={
                theme === 'dark'
                  ? 'Ativar modo claro (mapa Daylight)'
                  : 'Ativar modo escuro (mapa preto)'
              }
              title={
                theme === 'dark'
                  ? 'Mudar para modo claro'
                  : 'Mudar para modo escuro (mapa preto)'
              }
              data-testid="theme-toggle-button"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-slate-900/12 bg-white/90 px-3 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-sky-500/50 hover:text-sky-700 dark:border-slate-400/25 dark:bg-slate-900/75 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:text-cyan-200"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" />
                  <span className="hidden xl:inline">Claro</span>
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4 text-slate-600" aria-hidden="true" />
                  <span className="hidden xl:inline">Escuro</span>
                </>
              )}
            </button>
          )}

          {!showInlineControls && (
            <div
              className="relative inline-flex items-center group"
              title="em breve"
            >
              <button
                type="button"
                disabled
                aria-disabled="true"
                aria-describedby="vento-tooltip"
                aria-label="Camada de vento (em breve)"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-slate-900/10 bg-slate-100/80 px-3 text-xs font-medium text-slate-500 opacity-75 cursor-not-allowed dark:border-slate-400/20 dark:bg-slate-900/70 dark:text-slate-400 dark:opacity-65"
              >
                <Wind className="h-4 w-4 text-sky-500/70 dark:text-cyan-300/70" aria-hidden="true" />
                <span>Vento</span>
                <span
                  aria-hidden="true"
                  className="inline-flex h-5 w-9 items-center rounded-full bg-slate-300/90 p-0.5 dark:bg-slate-700/80"
                >
                  <span className="h-4 w-4 rounded-full bg-white dark:bg-slate-400 shadow-xs" />
                </span>
              </button>
              <span
                id="vento-tooltip"
                role="tooltip"
                className="pointer-events-none invisible opacity-0 transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 absolute right-0 top-full mt-1.5 z-40 whitespace-nowrap rounded-lg border border-slate-900/10 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white shadow-lg dark:border-slate-400/25 dark:bg-slate-950/95 dark:text-cyan-200"
              >
                em breve
              </span>
            </div>
          )}

          <button
            ref={infoButtonRef}
            type="button"
            onClick={onOpenInfo}
            aria-label="Informações sobre os dados e metodologia"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full border border-slate-900/12 bg-white/90 text-slate-600 shadow-xs transition hover:border-sky-500/50 hover:text-sky-600 dark:border-slate-400/25 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:border-cyan-400/45 dark:hover:text-cyan-200"
          >
            <Info className="h-4.5 w-4.5" aria-hidden="true" />
          </button>
        </div>

        {/* Center unified controls: Search + (Inline Source/Region/Date Replay on desktop) + Adopted Price */}
        <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] lg:order-2 lg:flex lg:flex-1 lg:items-center lg:justify-center lg:gap-2 min-w-0">
          {/* Plant Search Combobox */}
          <div
            ref={searchContainerRef}
            className="relative min-w-0 flex-1 lg:max-w-[260px] xl:max-w-[300px]"
          >
            <div className="flex items-center rounded-xl border border-slate-900/10 bg-slate-100/80 focus-within:border-sky-500/60 focus-within:bg-white dark:border-slate-400/20 dark:bg-slate-950/65 dark:focus-within:border-cyan-400/60 dark:focus-within:bg-slate-950/85">
              <span className="pointer-events-none pl-3 pr-1.5 text-slate-400 shrink-0">
                <Search className="h-4 w-4" aria-hidden="true" />
              </span>
              <input
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showDropdown}
                aria-controls="plant-search-listbox"
                aria-activedescendant={activeOptionId}
                aria-label="Buscar usina por nome ou ID ONS"
                value={searchQuery}
                onFocus={() => setIsDropdownOpen(true)}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  setIsDropdownOpen(true);
                  setHighlightedIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Buscar usina..."
                className="min-h-[40px] min-w-0 flex-1 bg-transparent pr-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setIsDropdownOpen(false);
                    setHighlightedIndex(0);
                  }}
                  aria-label="Limpar busca de usina"
                  className="inline-flex min-h-[40px] min-w-[36px] shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:text-slate-700 dark:hover:text-slate-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {showDropdown && (
              <div
                id="plant-search-listbox"
                role="listbox"
                aria-label="Resultados da busca de usinas"
                className="glass-card animate-dropdown-in absolute left-0 right-0 top-full z-50 mt-1.5 max-h-72 overflow-y-auto rounded-xl p-1.5 shadow-2xl"
              >
                {matches.length === 0 ? (
                  <p className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                    Nenhuma usina encontrada para "{searchQuery.trim()}".
                  </p>
                ) : (
                  matches.map((item, idx) => {
                    const risk = item.risco_severo[safeHorizon] ?? 0;
                    const riskStyle = getRiskStyle(risk);
                    const isHighlighted = idx === highlightedIndex;
                    const isSelected = item.ativo.id_ons === selectedPlantId;

                    return (
                      <button
                        key={item.ativo.id_ons}
                        id={`plant-option-${item.ativo.id_ons}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setHighlightedIndex(idx)}
                        onClick={() => handleSelectMatch(item)}
                        className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs transition ${
                          isHighlighted
                            ? 'bg-sky-500/12 text-slate-950 dark:bg-cyan-400/15 dark:text-white'
                            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                            {item.ativo.nome}
                          </p>
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {item.ativo.id_ons} · {item.ativo.fonte} ·{' '}
                            {item.ativo.estado}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${riskStyle.bgClass} ${riskStyle.borderClass} ${riskStyle.textClass}`}
                        >
                          {formatPercent(risk)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Option 3 Inline Controls: Segmented Fonte + Region Dropdown + Date/Replay Selector */}
          {showInlineControls && (
            <>
              {/* Segmented Source Control: Todas | Solar | Eólica */}
              {onChangeFonte && (
                <div
                  role="group"
                  aria-label="Filtrar por fonte"
                  className="inline-flex shrink-0 items-center rounded-full border border-slate-900/10 bg-slate-100/90 p-0.5 dark:border-slate-400/20 dark:bg-slate-900/80"
                >
                  <button
                    type="button"
                    aria-pressed={fonteFilter === 'TODAS'}
                    onClick={() => onChangeFonte('TODAS')}
                    className={segBtnClass(fonteFilter === 'TODAS')}
                  >
                    Todas
                  </button>
                  <button
                    type="button"
                    aria-pressed={fonteFilter === 'SOLAR'}
                    onClick={() =>
                      onChangeFonte(fonteFilter === 'SOLAR' ? 'TODAS' : 'SOLAR')
                    }
                    className={segBtnClass(fonteFilter === 'SOLAR')}
                  >
                    Solar
                  </button>
                  <button
                    type="button"
                    aria-pressed={fonteFilter === 'EOLICA'}
                    onClick={() =>
                      onChangeFonte(
                        fonteFilter === 'EOLICA' ? 'TODAS' : 'EOLICA',
                      )
                    }
                    className={segBtnClass(fonteFilter === 'EOLICA')}
                  >
                    Eólica
                  </button>
                </div>
              )}

              {/* Custom Glassmorphic Region Popover (matches Calendar design) */}
              {onChangeRegiao && (
                <div ref={regionContainerRef} className="relative shrink-0">
                  <button
                    type="button"
                    aria-expanded={isRegionOpen}
                    aria-label="Filtrar por região"
                    title="Filtrar usinas por região do Brasil"
                    data-testid="desktop-region-button"
                    onClick={() => {
                      setIsRegionOpen((prev) => !prev);
                      setIsCalendarOpen(false);
                      setIsDropdownOpen(false);
                    }}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition ${
                      regiaoFilter !== 'TODAS'
                        ? 'border-sky-500/45 bg-sky-50/95 text-sky-900 hover:border-sky-500/70 dark:border-cyan-400/45 dark:bg-cyan-400/15 dark:text-cyan-200'
                        : 'border-slate-900/10 bg-white/95 text-slate-800 hover:border-sky-500/50 dark:border-slate-400/20 dark:bg-slate-900/75 dark:text-slate-100 dark:hover:border-cyan-400/50'
                    }`}
                  >
                    <MapPin
                      className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-cyan-300"
                      aria-hidden="true"
                    />
                    <span className="whitespace-nowrap">{activeRegionLabel}</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                        isRegionOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {isRegionOpen && (
                    <div
                      role="dialog"
                      aria-label="Selecionar região do Brasil"
                      data-testid="desktop-region-popover"
                      className="glass-card animate-dropdown-in absolute right-0 top-full z-50 mt-2 w-60 rounded-2xl p-3 shadow-2xl space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-slate-900 dark:text-slate-50">
                            Região do Brasil
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Filtrar usinas por subsistema
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsRegionOpen(false)}
                          aria-label="Fechar seletor de região"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="space-y-1">
                        <button
                          type="button"
                          aria-pressed={regiaoFilter === 'TODAS'}
                          onClick={() => {
                            onChangeRegiao('TODAS');
                            setIsRegionOpen(false);
                          }}
                          className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs transition ${
                            regiaoFilter === 'TODAS'
                              ? 'bg-sky-500/15 font-semibold text-sky-800 dark:bg-cyan-400/20 dark:text-cyan-200'
                              : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <span
                              className="h-2 w-2 rounded-full bg-sky-500 dark:bg-cyan-400"
                              aria-hidden="true"
                            />
                            <span>Brasil (todas)</span>
                          </span>
                          {regiaoFilter === 'TODAS' && (
                            <Check
                              className="h-4 w-4 text-sky-600 dark:text-cyan-300"
                              aria-hidden="true"
                            />
                          )}
                        </button>

                        {availableRegioes.map((reg) => {
                          const isSelected = regiaoFilter === reg.code;
                          return (
                            <button
                              key={reg.code}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => {
                                onChangeRegiao(reg.code as RegiaoFilter);
                                setIsRegionOpen(false);
                              }}
                              className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs transition ${
                                isSelected
                                  ? 'bg-sky-500/15 font-semibold text-sky-800 dark:bg-cyan-400/20 dark:text-cyan-200'
                                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70'
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                <span
                                  className="h-2 w-2 rounded-full bg-emerald-500"
                                  aria-hidden="true"
                                />
                                <span>{reg.label}</span>
                              </span>
                              {isSelected && (
                                <Check
                                  className="h-4 w-4 text-sky-600 dark:text-cyan-300"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Custom Glassmorphic Calendar Popover (matches Mobile design) */}
              {onSelectDate && (
                <div ref={calendarContainerRef} className="relative shrink-0">
                  <button
                    id="replay-date-select"
                    type="button"
                    disabled={isDatasLoading || datas.length === 0}
                    aria-expanded={isCalendarOpen}
                    aria-label="Calendário de previsão e replay histórico"
                    title="Escolha um dos próximos 7 dias ou uma data passada (observado)"
                    data-testid="desktop-calendar-button"
                    onClick={() => {
                      setIsCalendarOpen((prev) => !prev);
                      setIsRegionOpen(false);
                      setIsDropdownOpen(false);
                    }}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition disabled:opacity-60 ${
                      isReplayMode
                        ? 'border-amber-500/45 bg-amber-50/95 text-amber-900 hover:border-amber-500/70 dark:border-amber-400/45 dark:bg-amber-400/15 dark:text-amber-200'
                        : 'border-slate-900/10 bg-white/95 text-slate-800 hover:border-sky-500/50 dark:border-slate-400/20 dark:bg-slate-900/75 dark:text-slate-100 dark:hover:border-cyan-400/50'
                    }`}
                  >
                    <Calendar
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isReplayMode
                          ? 'text-amber-600 dark:text-amber-300'
                          : 'text-sky-600 dark:text-cyan-300'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="tabular-nums whitespace-nowrap">
                      {datas.length === 0
                        ? isDatasLoading
                          ? 'Carregando...'
                          : 'Sem datas'
                        : isReplayMode
                          ? `${formatDateBr(currentDateValue) || currentDateValue} · Replay`
                          : activeForecastDay
                            ? `${activeForecastDay.dateBr} · ${activeForecastDay.label}`
                            : `${formatDateBr(currentDateValue) || currentDateValue} · Hoje`}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                        isCalendarOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {isCalendarOpen && (
                    <div
                      role="dialog"
                      aria-label="Selecionar data de previsão ou replay histórico"
                      data-testid="desktop-calendar-popover"
                      className="glass-card animate-dropdown-in absolute right-0 top-full z-50 mt-2 w-72 rounded-2xl p-3 shadow-2xl space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-slate-900 dark:text-slate-50">
                            Calendário de previsão
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Próximos 7 dias ou datas passadas (observado)
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsCalendarOpen(false)}
                          aria-label="Fechar seletor de data"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="max-h-72 overflow-y-auto space-y-1 pr-0.5">
                        {upcomingForecastDays.length > 0 && (
                          <>
                            <p className="px-2 pt-0.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                              {includeToday ? 'Hoje e próximos 7 dias' : 'Próximos 7 dias'}
                            </p>
                            {[...upcomingForecastDays].reverse().map((day) => {
                              const isSelected = !isReplayMode && safeHorizon === day.idx;
                              return (
                                <button
                                  key={day.iso}
                                  type="button"
                                  aria-pressed={isSelected}
                                  onClick={() => {
                                    if (onSelectForecastDay) {
                                      onSelectForecastDay(day.idx);
                                    } else if (baseLiveDate) {
                                      onSelectDate(baseLiveDate);
                                    }
                                    setIsCalendarOpen(false);
                                  }}
                                  className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs transition ${
                                    isSelected
                                      ? 'bg-sky-500/15 font-semibold text-sky-800 dark:bg-cyan-400/20 dark:text-cyan-200'
                                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70'
                                  }`}
                                >
                                  <span className="flex items-center gap-2">
                                    <span
                                      className="h-2 w-2 rounded-full bg-emerald-500"
                                      aria-hidden="true"
                                    />
                                    <span className="tabular-nums">{day.dateBr}</span>
                                    <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                      {day.weekday} · {day.label}
                                    </span>
                                  </span>
                                  {isSelected && (
                                    <Check
                                      className="h-4 w-4 text-sky-600 dark:text-cyan-300"
                                      aria-hidden="true"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </>
                        )}

                        {replayDates.length > 0 && (
                          <>
                            <p className="mt-2 border-t border-slate-900/10 px-2 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:border-slate-400/15 dark:text-slate-500">
                              Replay histórico
                            </p>
                            {replayDates.map((iso) => {
                              const isSelected = isReplayMode && iso === currentDateValue;
                              const weekday = getWeekdayPtBr(iso);
                              return (
                                <button
                                  key={iso}
                                  type="button"
                                  aria-pressed={isSelected}
                                  onClick={() => {
                                    onSelectDate(iso);
                                    setIsCalendarOpen(false);
                                  }}
                                  className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs transition ${
                                    isSelected
                                      ? 'bg-amber-500/15 font-semibold text-amber-800 dark:bg-amber-400/20 dark:text-amber-200'
                                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70'
                                  }`}
                                >
                                  <span className="flex items-center gap-2">
                                    <span
                                      className="h-2 w-2 rounded-full bg-amber-400"
                                      aria-hidden="true"
                                    />
                                    <span className="tabular-nums">
                                      {formatDateBr(iso) || iso}
                                    </span>
                                    {weekday && (
                                      <span className="text-[11px] font-normal text-slate-400 dark:text-slate-500">
                                        {weekday}
                                      </span>
                                    )}
                                  </span>
                                  {isSelected && (
                                    <Check
                                      className="h-4 w-4 text-amber-600 dark:text-amber-300"
                                      aria-hidden="true"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Adopted Price (R$/MWh) - No default value */}
          <div className="flex items-center gap-1.5 shrink-0">
            {!showInlineControls && (
              <label
                htmlFor="adopted-price-input"
                className="text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap"
              >
                Preço adotado (R$/MWh)
              </label>
            )}
            <div
              className={`flex items-center rounded-xl border bg-white/90 dark:bg-slate-950/65 ${
                isPriceInvalid
                  ? 'border-red-400/70 focus-within:border-red-500'
                  : 'border-slate-900/12 focus-within:border-cyan-400/60 dark:border-slate-400/20'
              }`}
            >
              {showInlineControls && (
                <span className="pointer-events-none pl-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  R$
                </span>
              )}
              <input
                ref={priceInputRef}
                id="adopted-price-input"
                type="text"
                inputMode="decimal"
                value={priceInputText}
                onChange={(event) => onPriceInputChange(event.target.value)}
                placeholder={showInlineControls ? '180' : 'ex: 180'}
                aria-label="Preço adotado (R$/MWh)"
                aria-invalid={isPriceInvalid}
                className={`min-h-[40px] bg-transparent text-xs sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500 ${
                  showInlineControls ? 'w-14 pl-1 pr-1 text-center' : 'w-20 sm:w-24 pl-3 pr-2'
                }`}
              />
              {showInlineControls && (
                <span className="pointer-events-none pr-2 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  /MWh
                </span>
              )}
              {priceInputText.length > 0 && (
                <button
                  type="button"
                  onClick={onClearPrice}
                  aria-label="Limpar preço adotado"
                  className="inline-flex min-h-[38px] min-w-[32px] shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:text-slate-700 dark:hover:text-slate-100"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
