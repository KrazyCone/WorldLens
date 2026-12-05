import type { Route } from '../App';

export interface PageProps {
  navigate: (route: Route) => void;
  onError?: (message: string | null) => void;
}
