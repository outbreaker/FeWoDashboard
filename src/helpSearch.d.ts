export type HelpDestination =
  | 'overview'
  | 'properties'
  | 'finances'
  | 'bookings'
  | 'documents'
  | 'tax-travel'
  | 'loans'
  | 'tax';

export interface HelpPage {
  label: string;
  description: string;
  destination: HelpDestination;
  keywords: string;
}

export function findHelpPages(query: string): HelpPage[];
