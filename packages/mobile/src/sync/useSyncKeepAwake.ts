import { useEffect } from 'react';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

const TAG = 'scholarmancy-sync';

/** Keep the screen on while a portal sync is on this screen. */
export function useSyncKeepAwake(): void {
  useEffect(() => {
    void activateKeepAwakeAsync(TAG);
    return () => {
      deactivateKeepAwake(TAG);
    };
  }, []);
}
