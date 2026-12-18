import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'
import type { FeedStatus, TickEntry, TickStore } from './tick-store'

export const TickStoreContext = createContext<TickStore | null>(null)

function useStore(): TickStore {
  const store = useContext(TickStoreContext)
  if (!store) throw new Error('useTick needs a <TickStoreContext value={store}> above it')
  return store
}

/** Latest tick and stale flag for one symbol. Re-renders at most once per frame. */
export function useTick(symbol: string): TickEntry {
  const store = useStore()
  const subscribe = useCallback((onChange: () => void) => store.subscribe(symbol, onChange), [store, symbol])
  const get = () => store.get(symbol)
  return useSyncExternalStore(subscribe, get, get)
}

export function useFeedStatus(): FeedStatus {
  const store = useStore()
  return useSyncExternalStore(store.subscribeStatus, store.getStatus, () => 'idle')
}
