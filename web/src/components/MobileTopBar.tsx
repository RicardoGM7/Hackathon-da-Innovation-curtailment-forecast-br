import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { Calendar, Check, DollarSign, Info, Search, X, Zap } from 'lucide-react';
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

export interface MobileTopBarProps {
  health?: HealthResponse;
  ativos: readonly PortfolioAtivoItem[];
  horizonIndex: number;
  selectedPlantId: string | null;
  onSelectPlant: (idOns: string) => void;
  datas: readonly string[];
  ultimaData?: string;
  selectedDate: string | null;
  onSelectDate: (isoDate: string) => void;
  onSelectForecastDay?: (horizonIndex: number) => void;
  includeToday?: boolean;
  isDatasLoading?: boolean;
  fonteFilter: FonteFilter;
  regiaoFilter: RegiaoFilter;
  availableRegioes: ReadonlyArray<{ code: string; label: string }>;
  onChangeFonte: (fonte: FonteFilter) => void;
  onChangeRegiao: (regiao: RegiaoFilter) => void;
  onResetFilters: () => void;
  priceInputText: string;
  onPriceInputChange: (nextRaw: string) => void;
  onClearPrice: () => void;
  onOpenInfo: () => void;
  infoButtonRef?: RefObject<HTMLButtonElement | null>;
  priceInputRef?: RefObject<HTMLInputElement | null>;
}

const MAX_SEARCH_RESULTS = 8;

export function MobileTopBar({
  health,
  ativos,
  horizonIndex,
  selectedPlantId,
  onSelectPlant,
  datas,
  ultimaData,
  selectedDate,
  onSelectDate,
  onSelectForecastDay,
  includeToday = false,
  isDatasLoading = false,
  fonteFilter,
  regiaoFilter,
  availableRegioes,
  onChangeFonte,
  onChangeRegiao,
  onResetFilters,
  priceInputText,
  onPriceInputChange,
  onClearPrice,
  onOpenInfo,
  infoButtonRef,
  priceInputRef,
}: MobileTopBarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [isPriceOpen, setIsPriceOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const forecastHorizonList = useMemo(
    () =>
      includeToday
        ? [0, 1, 2, 3, 4, 5, 6, 7]
        : Array.from({ length: TIMELINE_HORIZON_COUNT }, (_, i) => i + 1),
    [includeToday],
  );
  const safeHorizon = clampHorizonIndex(horizonIndex, forecastHorizonList.length);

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
  const isTodasActive = fonteFilter === 'TODAS' && regiaoFilter === 'TODAS';

  const parsedPrice = parsePriceInput(priceInputText);
  const hasValidPrice = parsedPrice !== null;
  const isPriceInvalid = priceInputText.trim().length > 0 && !hasValidPrice;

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

  const showSearchDropdown = isSearchOpen && searchQuery.trim().length > 0;

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsSearchOpen(false);
        setIsCalendarOpen(false);
        setIsPriceOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const handleSelectMatch = (item: PortfolioAtivoItem) => {
    setSearchQuery(item.ativo.nome);
    setIsSearchOpen(false);
    setHighlightedIndex(0);
    onSelectPlant(item.ativo.id_ons);
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setIsSearchOpen(false);
      return;
    }
    if (!showSearchDropdown || matches.length === 0) {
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

  const chipClass = (active: boolean) =>
    `min-h-[38px] shrink-0 rounded-full border px-3.5 text-xs font-semibold shadow-sm transition ${
      active
        ? 'border-sky-500 bg-sky-500 text-white shadow-sky-500/25 dark:border-cyan-400/75 dark:bg-cyan-400/20 dark:text-cyan-200'
        : 'border-slate-900/10 bg-white/95 text-slate-700 hover:text-slate-950 dark:border-slate-400/20 dark:bg-slate-900/85 dark:text-slate-200'
    }`;

  return (
    <div ref={rootRef} className="pointer-events-none flex flex-col gap-2">
      {/* Floating Google-Maps-style rounded search pill */}
      <div className="pointer-events-auto relative">
        <div className="glass-pill flex items-center gap-1 rounded-full px-2 py-1">
          {/* Compact Brand Mark */}
          <span
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-500/12 text-sky-600 dark:bg-cyan-400/15 dark:text-cyan-300"
            aria-hidden="true"
          >
            <Zap className="h-4.5 w-4.5 fill-current/25" />
          </span>

          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="shrink-0 text-sm font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Fullia
            </span>
            {health?.fonte_dados === 'demo' && (
              <span
                className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-800 dark:text-amber-200"
                data-testid="demo-badge"
              >
                DEMO
              </span>
            )}
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
              ·
            </span>
            <div className="flex min-w-0 flex-1 items-center">
              <Search
                className="mr-1.5 h-3.5 w-3.5 shrink-0 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showSearchDropdown}
                aria-controls="mobile-plant-search-listbox"
                aria-label="Buscar usina por nome ou ID ONS"
                value={searchQuery}
                onFocus={() => {
                  setIsSearchOpen(true);
                  setIsCalendarOpen(false);
                  setIsPriceOpen(false);
                }}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  setIsSearchOpen(true);
                  setHighlightedIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Buscar usina..."
                className="min-h-[40px] min-w-0 flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setIsSearchOpen(false);
                  }}
                  aria-label="Limpar busca de usina"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Price (R$/MWh) Picker Button next to Calendar */}
          <button
            type="button"
            onClick={() => {
              const nextOpen = !isPriceOpen;
              setIsPriceOpen(nextOpen);
              setIsCalendarOpen(false);
              setIsSearchOpen(false);
              if (nextOpen) {
                window.setTimeout(() => priceInputRef?.current?.focus(), 40);
              }
            }}
            aria-expanded={isPriceOpen}
            aria-label="Definir preço da energia em R$/MWh"
            title={
              hasValidPrice
                ? `Preço adotado: R$ ${priceInputText.trim()}/MWh`
                : 'Definir preço (R$/MWh)'
            }
            data-testid="mobile-price-button"
            className={`relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${
              isPriceOpen
                ? 'bg-slate-100 text-sky-600 dark:bg-slate-800/70 dark:text-cyan-300'
                : 'text-slate-600 hover:bg-slate-100 hover:text-sky-600 dark:text-slate-200 dark:hover:bg-slate-800/70'
            }`}
          >
            <DollarSign className="h-4.5 w-4.5" aria-hidden="true" />
          </button>

          {/* Calendar Replay Picker Button */}
          <button
            type="button"
            onClick={() => {
              setIsCalendarOpen((prev) => !prev);
              setIsSearchOpen(false);
              setIsPriceOpen(false);
            }}
            aria-expanded={isCalendarOpen}
            aria-label="Escolher data de emissão ou modo replay"
            title="Escolher data (Hoje ou Replay histórico)"
            data-testid="mobile-calendar-button"
            className={`relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${
              isCalendarOpen || isReplayMode
                ? 'bg-amber-500/15 text-amber-700 dark:bg-amber-400/20 dark:text-amber-300'
                : 'text-slate-600 hover:bg-slate-100 hover:text-sky-600 dark:text-slate-200 dark:hover:bg-slate-800/70'
            }`}
          >
            <Calendar className="h-4.5 w-4.5" aria-hidden="true" />
            {isReplayMode && (
              <span
                className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-slate-900"
                aria-hidden="true"
              />
            )}
          </button>

          {/* Info button */}
          <button
            ref={infoButtonRef}
            type="button"
            onClick={() => {
              setIsCalendarOpen(false);
              setIsPriceOpen(false);
              onOpenInfo();
            }}
            aria-label="Informações sobre os dados e metodologia"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 transition hover:bg-slate-100 hover:text-sky-600 dark:text-slate-200 dark:hover:bg-slate-800/70"
          >
            <Info className="h-4.5 w-4.5" aria-hidden="true" />
          </button>
        </div>

        {/* Search Dropdown */}
        {showSearchDropdown && (
          <div
            id="mobile-plant-search-listbox"
            role="listbox"
            aria-label="Resultados da busca de usinas"
            className="glass-card animate-dropdown-in absolute left-0 right-0 top-full z-50 mt-2 max-h-64 overflow-y-auto rounded-2xl p-1.5 shadow-2xl"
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
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelectMatch(item)}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition ${
                      isHighlighted
                        ? 'bg-sky-500/12 text-slate-950 dark:bg-cyan-400/15 dark:text-white'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                        {item.ativo.nome}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {item.ativo.estado} · {item.ativo.fonte} · {item.ativo.id_ons}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${riskStyle.bgClass} ${riskStyle.borderClass} ${riskStyle.textClass}`}
                    >
                      {formatPercent(risk)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}

        {/* Calendar / Forecast & Replay Date Popover */}
        {isCalendarOpen && (
          <div
            role="dialog"
            aria-label="Selecionar data de previsão ou replay histórico"
            data-testid="mobile-calendar-popover"
            className="glass-card animate-dropdown-in absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl p-3 shadow-2xl space-y-2"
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

            {isDatasLoading || datas.length === 0 ? (
              <p className="py-3 text-center text-xs text-slate-500 dark:text-slate-400">
                {isDatasLoading ? 'Carregando datas...' : 'Sem datas disponíveis'}
              </p>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-1 pr-0.5">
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
                          data-testid={`calendar-forecast-day-${day.horizonte}`}
                          aria-pressed={isSelected}
                          onClick={() => {
                            if (onSelectForecastDay) {
                              onSelectForecastDay(day.idx);
                            } else if (baseLiveDate) {
                              onSelectDate(baseLiveDate);
                            }
                            setIsCalendarOpen(false);
                          }}
                          className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs transition ${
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
                          data-testid={`calendar-replay-date-${iso}`}
                          aria-pressed={isSelected}
                          onClick={() => {
                            onSelectDate(iso);
                            setIsCalendarOpen(false);
                          }}
                          className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs transition ${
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
            )}
          </div>
        )}

        {/* Compact Price Popover */}
        {isPriceOpen && (
          <div
            role="dialog"
            aria-label="Definir preço adotado em R$/MWh"
            className="glass-card animate-dropdown-in absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl p-3 shadow-2xl space-y-2"
          >
            <div className="flex items-center justify-between">
              <label
                htmlFor="mobile-adopted-price-input"
                className="text-xs font-bold text-slate-900 dark:text-slate-50"
              >
                Preço adotado (R$/MWh)
              </label>
              <button
                type="button"
                onClick={() => setIsPriceOpen(false)}
                aria-label="Fechar campo de preço"
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <div
              className={`flex items-center rounded-xl border bg-slate-50 dark:bg-slate-950/75 ${
                isPriceInvalid
                  ? 'border-red-400'
                  : 'border-slate-900/15 focus-within:border-sky-500 dark:border-slate-400/25'
              }`}
            >
              <span className="pl-3 text-xs font-semibold text-slate-500">R$</span>
              <input
                ref={priceInputRef}
                id="mobile-adopted-price-input"
                type="text"
                inputMode="decimal"
                value={priceInputText}
                onChange={(event) => onPriceInputChange(event.target.value)}
                placeholder="ex: 180"
                aria-label="Preço adotado (R$/MWh)"
                className="min-h-[42px] min-w-0 flex-1 bg-transparent px-2 text-sm text-slate-900 focus:outline-none dark:text-slate-100"
              />
              {priceInputText.length > 0 && (
                <button
                  type="button"
                  onClick={onClearPrice}
                  aria-label="Limpar preço adotado"
                  className="inline-flex h-9 w-9 items-center justify-center text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Usado para estimar a receita em risco (R$).
            </p>
          </div>
        )}
      </div>

      {/* Single Horizontal Scrollable Row of Floating Filter Chips */}
      <div
        role="group"
        aria-label="Filtros rápidos de fonte, região e preço"
        className="pointer-events-auto flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar"
      >
        <button
          type="button"
          aria-pressed={isTodasActive}
          onClick={onResetFilters}
          className={chipClass(isTodasActive)}
        >
          Todas
        </button>

        <button
          type="button"
          aria-pressed={fonteFilter === 'SOLAR'}
          onClick={() =>
            onChangeFonte(fonteFilter === 'SOLAR' ? 'TODAS' : 'SOLAR')
          }
          className={chipClass(fonteFilter === 'SOLAR')}
        >
          Solar
        </button>

        <button
          type="button"
          aria-pressed={fonteFilter === 'EOLICA'}
          onClick={() =>
            onChangeFonte(fonteFilter === 'EOLICA' ? 'TODAS' : 'EOLICA')
          }
          className={chipClass(fonteFilter === 'EOLICA')}
        >
          Eólica
        </button>

        {availableRegioes.map((reg) => {
          const isSelected = regiaoFilter === reg.code;
          return (
            <button
              key={reg.code}
              type="button"
              aria-pressed={isSelected}
              onClick={() =>
                onChangeRegiao(isSelected ? 'TODAS' : (reg.code as RegiaoFilter))
              }
              className={chipClass(isSelected)}
            >
              {reg.label}
            </button>
          );
        })}

        {/* Compact Date Status Pill (also opens calendar) */}
        {currentDateValue && (
          <button
            type="button"
            onClick={() => {
              setIsCalendarOpen((prev) => !prev);
              setIsPriceOpen(false);
            }}
            className={`min-h-[38px] shrink-0 rounded-full border px-3 text-xs font-semibold shadow-sm transition ${
              isReplayMode
                ? 'border-amber-500/50 bg-amber-50/95 text-amber-800 dark:border-amber-400/50 dark:bg-amber-400/20 dark:text-amber-200'
                : 'border-slate-900/10 bg-white/95 text-slate-700 dark:border-slate-400/20 dark:bg-slate-900/85 dark:text-slate-200'
            }`}
          >
            {isReplayMode
              ? `${formatDateBr(currentDateValue).slice(0, 5)} · Replay`
              : activeForecastDay
                ? `${activeForecastDay.shortDateBr} · ${activeForecastDay.label}`
                : `${formatDateBr(currentDateValue).slice(0, 5)} · Hoje`}
          </button>
        )}

        {/* Compact Price Chip (opens price popover) */}
        <button
          type="button"
          onClick={() => {
            setIsPriceOpen((prev) => !prev);
            setIsCalendarOpen(false);
            window.setTimeout(() => priceInputRef?.current?.focus(), 40);
          }}
          className={`min-h-[38px] shrink-0 rounded-full border px-3 text-xs font-semibold shadow-sm transition ${
            hasValidPrice
              ? 'border-sky-500/40 bg-sky-50/95 text-sky-800 dark:border-cyan-400/45 dark:bg-cyan-400/15 dark:text-cyan-200'
              : 'border-slate-900/10 bg-white/95 text-slate-700 dark:border-slate-400/20 dark:bg-slate-900/85 dark:text-slate-200'
          }`}
        >
          {hasValidPrice ? `R$ ${priceInputText.trim()}/MWh` : 'R$/MWh'}
        </button>
      </div>
    </div>
  );
}
