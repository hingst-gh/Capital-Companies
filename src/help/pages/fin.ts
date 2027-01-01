/** FIN: its sub-tabs, in both apps. Statement lines explain themselves when tapped and get no steps of their own. */
import type { HelpPage } from '../types.ts';

export const FIN: HelpPage[] = [
  { key: 'fin/IS', title: 'FIN · INCOME STATEMENT', intro: 'What the company sold, what that cost, and the profit that was left.', steps: [] },
  { key: 'fin/BS', title: 'FIN · BALANCE SHEET', intro: 'What the company owns and what it owes at one moment. The difference belongs to its owners.', steps: [] },
  { key: 'fin/CF', title: 'FIN · CASH FLOW', intro: 'Where the cash came from and where it went, which is not always the same as profit.', steps: [] },
  { key: 'fin/FUNDING', title: 'FIN · FUNDING', intro: 'How the company gets money from others: loans, bonds and shares.', steps: [] },
  { key: 'fin/TAX', title: 'FIN · TAX', intro: 'The tax the company owes on its profits, and when it has to be paid.', steps: [] },
];
