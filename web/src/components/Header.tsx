import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { Info, Search, Wind, X, Zap } from 'lucide-react';
import type { HealthResponse, PortfolioAtivoItem } from '../api/types';
import { getRiskStyle } from '../constants/colors';
import { filterPortfolioAtivos } from '../utils/filters';
import { formatPercent } from '../utils/format';
import { clampHorizonIndex } from '../utils/map';
import { parsePriceInput } from '../utils/storage';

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
  infoButtonRef,
  priceInputRef,
}: HeaderProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  const safeHorizon = clampHorizonIndex(horizonIndex);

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

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false);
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

  return (
    <header className="glass-card relative z-30 rounded-2xl px-3 py-2.5 sm:px-4 sm:py-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5 lg:flex-nowrap">
        {/* Brand + DEMO badge */}
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-400/35 bg-cyan-400/15 text-cyan-300 shadow-[0_0_20px_rgba(34,211,238,0.18)]">
            <Zap className="h-5 w-5 fill-cyan-300/30" aria-hidden="true" />
          </span>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-slate-50">
              Fullia
            </h1>
            {health?.fonte_dados === 'demo' && (
              <span
                className="inline-flex items-center rounded-full border border-amber-400/50 bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-amber-200 uppercase"
                data-testid="demo-badge"
              >
                DADOS DEMO
              </span>
            )}
          </div>
        </div>

        {/* Right actions on mobile row 1 / desktop end: disabled Vento + Info */}
        <div className="flex items-center gap-2 lg:order-3 shrink-0">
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
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-slate-400/20 bg-slate-900/70 px-3 text-xs font-medium text-slate-400 opacity-65 cursor-not-allowed"
            >
              <Wind className="h-4 w-4 text-cyan-300/70" aria-hidden="true" />
              <span>Vento</span>
              <span
                aria-hidden="true"
                className="inline-flex h-5 w-9 items-center rounded-full bg-slate-700/80 p-0.5"
              >
                <span className="h-4 w-4 rounded-full bg-slate-400" />
              </span>
            </button>
            <span
              id="vento-tooltip"
              role="tooltip"
              className="pointer-events-none invisible opacity-0 transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 absolute right-0 top-full mt-1.5 z-40 whitespace-nowrap rounded-lg border border-slate-400/25 bg-slate-950/95 px-2.5 py-1 text-[11px] font-medium text-cyan-200 shadow-lg"
            >
              em breve
            </span>
          </div>

          <button
            ref={infoButtonRef}
            type="button"
            onClick={onOpenInfo}
            aria-label="Informações sobre os dados e metodologia"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-slate-400/25 bg-slate-900/70 text-slate-200 transition hover:border-cyan-400/45 hover:text-cyan-200"
          >
            <Info className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Search + Adopted Price inputs */}
        <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] lg:order-2 lg:flex lg:flex-1 lg:items-center lg:justify-end lg:gap-3">
          {/* Plant Search Combobox */}
          <div
            ref={searchContainerRef}
            className="relative min-w-0 flex-1 lg:max-w-sm"
          >
            <div className="flex items-center rounded-xl border border-slate-400/20 bg-slate-950/65 focus-within:border-cyan-400/60">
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
                placeholder="Buscar usina (nome ou ID ONS)..."
                className="min-h-[44px] min-w-0 flex-1 bg-transparent pr-2 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none"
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
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:text-slate-100"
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
                className="glass-card absolute left-0 right-0 top-full z-50 mt-1.5 max-h-72 overflow-y-auto rounded-xl p-1.5 shadow-2xl"
              >
                {matches.length === 0 ? (
                  <p className="px-3 py-2.5 text-xs text-slate-400">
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
                            ? 'bg-cyan-400/15 text-white'
                            : 'text-slate-200 hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-100">
                            {item.ativo.nome}
                          </p>
                          <p className="truncate text-[11px] text-slate-400">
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

          {/* Adopted Price (R$/MWh) - No default value */}
          <div className="flex items-center gap-2 shrink-0">
            <label
              htmlFor="adopted-price-input"
              className="text-[11px] font-medium text-slate-300 whitespace-nowrap"
            >
              Preço adotado (R$/MWh)
            </label>
            <div
              className={`flex items-center rounded-xl border bg-slate-950/65 ${
                isPriceInvalid
                  ? 'border-red-400/60 focus-within:border-red-400'
                  : 'border-slate-400/20 focus-within:border-cyan-400/60'
              }`}
            >
              <input
                ref={priceInputRef}
                id="adopted-price-input"
                type="text"
                inputMode="decimal"
                value={priceInputText}
                onChange={(event) => onPriceInputChange(event.target.value)}
                placeholder="ex: 180"
                aria-label="Preço adotado (R$/MWh)"
                aria-invalid={isPriceInvalid}
                className="min-h-[44px] w-20 sm:w-24 bg-transparent pl-3 pr-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              {priceInputText.length > 0 && (
                <button
                  type="button"
                  onClick={onClearPrice}
                  aria-label="Limpar preço adotado"
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:text-slate-100"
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
