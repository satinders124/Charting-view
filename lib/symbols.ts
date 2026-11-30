import type { AssetClass, SymbolInfo } from './types';

export function classifySymbol(symbol: string): AssetClass {
  if (symbol.startsWith('X:')) return 'crypto';
  if (symbol.startsWith('C:')) return 'forex';
  if (symbol.startsWith('I:')) return 'index';
  return 'stock';
}

/** Polygon prefixes tickers by asset class (X:BTCUSD, C:EURUSD, I:SPX). Show them TradingView-style. */
export function displaySymbol(symbol: string): string {
  return symbol.replace(/^[XCI]:/, '');
}

export function assetClassLabel(ac: AssetClass): string {
  switch (ac) {
    case 'stock':
      return 'Stocks';
    case 'crypto':
      return 'Crypto';
    case 'forex':
      return 'Forex';
    case 'index':
      return 'Indices';
  }
}

export const ASSET_CLASS_COLORS: Record<AssetClass, string> = {
  stock: 'text-tv-stock',
  crypto: 'text-tv-crypto',
  forex: 'text-tv-forex',
  index: 'text-tv-index',
};

export const ASSET_CLASS_HEX: Record<AssetClass, string> = {
  stock: '#2962ff',
  crypto: '#ff9800',
  forex: '#ab47bc',
  index: '#e57383',
};

const info = (symbol: string, name: string, assetClass: AssetClass, exchange?: string): SymbolInfo => ({
  symbol,
  name,
  assetClass,
  exchange,
});

export const POPULAR: Record<AssetClass, SymbolInfo[]> = {
  index: [
    info('I:SPX', 'S&P 500 Index', 'index', 'S&P'),
    info('I:NDX', 'Nasdaq 100 Index', 'index', 'Nasdaq'),
    info('I:DJI', 'Dow Jones Industrial Average', 'index', 'Dow Jones'),
    info('I:RUT', 'Russell 2000 Index', 'index', 'Russell'),
    info('I:VIX', 'CBOE Volatility Index', 'index', 'CBOE'),
  ],
  stock: [
    info('AAPL', 'Apple Inc.', 'stock', 'NASDAQ'),
    info('MSFT', 'Microsoft Corporation', 'stock', 'NASDAQ'),
    info('NVDA', 'NVIDIA Corporation', 'stock', 'NASDAQ'),
    info('TSLA', 'Tesla, Inc.', 'stock', 'NASDAQ'),
    info('AMZN', 'Amazon.com, Inc.', 'stock', 'NASDAQ'),
    info('GOOGL', 'Alphabet Inc. Class A', 'stock', 'NASDAQ'),
    info('META', 'Meta Platforms, Inc.', 'stock', 'NASDAQ'),
    info('AMD', 'Advanced Micro Devices', 'stock', 'NASDAQ'),
    info('NFLX', 'Netflix, Inc.', 'stock', 'NASDAQ'),
    info('SPY', 'SPDR S&P 500 ETF Trust', 'stock', 'NYSE Arca'),
    info('QQQ', 'Invesco QQQ Trust', 'stock', 'NASDAQ'),
    info('IWM', 'iShares Russell 2000 ETF', 'stock', 'NYSE Arca'),
  ],
  crypto: [
    info('X:BTCUSD', 'Bitcoin', 'crypto', 'Crypto'),
    info('X:ETHUSD', 'Ethereum', 'crypto', 'Crypto'),
    info('X:SOLUSD', 'Solana', 'crypto', 'Crypto'),
    info('X:XRPUSD', 'XRP', 'crypto', 'Crypto'),
    info('X:DOGEUSD', 'Dogecoin', 'crypto', 'Crypto'),
    info('X:ADAUSD', 'Cardano', 'crypto', 'Crypto'),
    info('X:AVAXUSD', 'Avalanche', 'crypto', 'Crypto'),
    info('X:LINKUSD', 'Chainlink', 'crypto', 'Crypto'),
    info('X:DOTUSD', 'Polkadot', 'crypto', 'Crypto'),
    info('X:LTCUSD', 'Litecoin', 'crypto', 'Crypto'),
  ],
  forex: [
    info('C:XAUUSD', 'Gold (one troy ounce) / U.S. Dollar', 'forex', 'FX'),
    info('C:EURUSD', 'Euro / U.S. Dollar', 'forex', 'FX'),
    info('C:GBPUSD', 'British Pound / U.S. Dollar', 'forex', 'FX'),
    info('C:USDJPY', 'U.S. Dollar / Japanese Yen', 'forex', 'FX'),
    info('C:AUDUSD', 'Australian Dollar / U.S. Dollar', 'forex', 'FX'),
    info('C:USDCAD', 'U.S. Dollar / Canadian Dollar', 'forex', 'FX'),
    info('C:USDCHF', 'U.S. Dollar / Swiss Franc', 'forex', 'FX'),
    info('C:NZDUSD', 'New Zealand Dollar / U.S. Dollar', 'forex', 'FX'),
    info('C:EURGBP', 'Euro / British Pound', 'forex', 'FX'),
    info('C:EURJPY', 'Euro / Japanese Yen', 'forex', 'FX'),
    info('C:GBPJPY', 'British Pound / Japanese Yen', 'forex', 'FX'),
  ],
};

export const DEFAULT_WATCHLIST = [
  'AAPL',
  'MSFT',
  'NVDA',
  'TSLA',
  'SPY',
  'QQQ',
  'X:BTCUSD',
  'X:ETHUSD',
  'C:EURUSD',
  'C:USDJPY',
];

export const DEFAULT_SYMBOL: SymbolInfo = info('AAPL', 'Apple Inc.', 'stock', 'NASDAQ');

const ALL_POPULAR = [...POPULAR.index, ...POPULAR.stock, ...POPULAR.crypto, ...POPULAR.forex];

export function nameFor(symbol: string): string {
  return ALL_POPULAR.find((s) => s.symbol === symbol)?.name ?? '';
}

export function infoFor(symbol: string): SymbolInfo {
  const found = ALL_POPULAR.find((s) => s.symbol === symbol);
  if (found) return found;
  return { symbol, name: '', assetClass: classifySymbol(symbol) };
}

/** Search the built-in crypto / forex / index universe (Polygon has no reference search for these). */
export function searchBuiltin(query: string): SymbolInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return [...POPULAR.crypto, ...POPULAR.forex, ...POPULAR.index].filter(
    (s) =>
      s.symbol.toLowerCase().includes(q) ||
      displaySymbol(s.symbol).toLowerCase().includes(q) ||
      s.name.toLowerCase().includes(q),
  );
}

export function pricePrecisionFor(price: number, assetClass: AssetClass): number {
  if (!Number.isFinite(price) || price <= 0) return 2;
  if (assetClass === 'forex') return price >= 20 ? 3 : 5;
  if (assetClass === 'crypto') {
    if (price >= 1000) return 2;
    if (price >= 1) return 3;
    if (price >= 0.01) return 5;
    return 8;
  }
  return 2;
}
