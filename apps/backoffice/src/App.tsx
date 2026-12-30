import { PageHeader } from '@erp/ui';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from './api';
import { AccountsScreen, ExpenseCategoriesScreen, LedgerScreen } from './accounting/AccountsScreens';
import { BankAccountsScreen } from './accounting/BankAccountsScreen';
import { PaymentMethodsScreen } from './accounting/PaymentMethodsScreen';
import { MoneyListScreen } from './accounting/MoneyListScreens';
import { DocumentScreen } from './accounting/MoneyScreen';
import { PeriodsScreen } from './accounting/PeriodsScreen';
import { VoucherScreen } from './accounting/VoucherScreen';
import { CategoriesScreen } from './catalog/CategoriesScreen';
import { ItemEditScreen, NewItemScreen } from './catalog/ItemForm';
import { ItemPage } from './catalog/ItemPage';
import { ItemsScreen } from './catalog/ItemsScreen';
import { DashboardScreen } from './dashboard/DashboardScreen';
import { LabelsScreen } from './catalog/LabelsScreen';
import { AdjustmentScreen, AdjustmentsScreen } from './inventory/AdjustmentScreen';
import { StockCardScreen, StockSettingsScreen, TransferNeededScreen } from './inventory/StockScreens';
import { TransferScreen, TransfersScreen } from './inventory/TransferScreen';
import { ReceiptsScreen, ReturnsScreen } from './purchasing/PurchaseLists';
import { ReceiptScreen } from './purchasing/ReceiptScreen';
import { ReturnScreen } from './purchasing/ReturnScreen';
import { SupplierScreen, SuppliersScreen } from './purchasing/SuppliersScreen';
import { FitterScreen, FittersScreen } from './fitters/FittersScreen';
import { SalesSettingsScreen } from './fitters/SalesSettingsScreen';
import { CustomerScreen, CustomersScreen } from './customers/CustomersScreen';
import { BootSkeleton } from './layout/BootSkeleton';
import { mayOpen } from './layout/menu';
import { allowed, MENU, Shell } from './layout/Shell';
import { navigate, queryOf, useRoute, type Route } from './router';
import { CountersScreen } from './screens/CountersScreen';
import { ShopSettingsScreen } from './screens/ShopSettingsScreen';
import { AiConnectionsScreen } from './screens/AiConnectionsScreen';
import { ConnectScreen } from './screens/ConnectScreen';
import { LoginScreen } from './screens/LoginScreen';
import { PasswordScreen } from './screens/PasswordScreen';
import {
  AgeingScreen,
  ExceptionsScreen,
  OverridesScreen,
  SalesRegisterScreen,
  StockReportScreen,
  TraceScreen,
  VoidsReturnsScreen,
} from './reports/ReportViews';
import { CorrectBillScreen } from './reports/CorrectBillScreen';
import { BillScreen } from './reports/BillScreen';
import { HeldBillScreen } from './reports/HeldBillScreen';
import { HeldBillsScreen } from './reports/HeldBillsScreen';
import { BillsScreen, SalesReturnsScreen } from './reports/SalesDocumentScreens';
import {
  BalanceSheetScreen,
  CashBookScreen,
  DayBookScreen,
  ExpensesScreen,
  ProfitLossScreen,
  ReportsHomeScreen,
  TrialBalanceScreen,
} from './reports/FinancialScreens';
import {
  DeadStockScreen,
  InventoryAnalysisScreen,
  ReorderScreen,
  StockAtScreen,
  StockLedgerScreen,
  StockMovementScreen,
} from './reports/StockReportScreens';
import {
  PurchaseRegisterScreen,
  RatesScreen,
  SalesOverTimeScreen,
  SalesProfitScreen,
} from './reports/SalesReportScreens';
import { PrintProvider } from './reports/frame/ReportFrame';
import {
  BalanceTrendScreen,
  CashFlowScreen,
  CollectionsScreen,
  OverdueScreen,
  OverLimitScreen,
  PartnerLedgerScreen,
  StatementsScreen,
  UserActivityScreen,
} from './reports/PartnerReportScreens';
import { CashVarianceScreen, DayReconciliationScreen } from './screens/ReportsScreens';
import { PersonScreen } from './staff/PersonScreen';
import { StaffScreen } from './staff/StaffScreen';
import { applyTheme, type Theme } from './theme';
import { notify, ScreenGuard, ShopDatesProvider, useHeld } from './ui';

// The back office: sign in, the forced password change (W1-02), then the layout with its menu and the screen named by
// the address (W1-04 plan).

export interface Me {
  tenantId: string;
  user: { id: string; username: string; fullName: string };
  permissions: string[];
  mustChangePassword: boolean;
  /** For the reports' print header (W2-01). */
  shopName?: string;
  /** How the shop writes dates (W2-29, D-141). */
  locale?: string;
  timeZone?: string;
  /** The person's theme, kept on the server (W2-07, D-120). */
  theme?: Theme;
}

/** The screen to show: the one addressed if this person may open it, otherwise the first one they may. */
function screenFor(route: Route, permissions: readonly string[]): Route | null {
  const items = MENU.flatMap((g) => g.items);
  if (mayOpen(route.screen, permissions)) return route;
  const first = items.find((i) => allowed(i, permissions));
  return first ? ({ screen: first.screens[0]! } as Route) : null;
}

export function App({ api: rawApi }: { api: Api }) {
  const { t } = useTranslation();
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [sessionEnded, setSessionEnded] = useState(false);
  const route = useRoute();

  // Signed in, a call refused as `unauthenticated` means the session ended (48 h unused, 7 days, or revoked; D-155):
  // back to sign-in, keeping the address. Keyed on the error, not the status: a wrong current password is a 401 too.
  const api = useMemo<Api>(
    () => async (method, path, body) => {
      const r = await rawApi(method, path, body);
      if (r.status === 401 && (r.body as { error?: unknown } | null)?.error === 'unauthenticated') {
        notify.clear();
        setSessionEnded(true);
        setMe(null);
      }
      return r;
    },
    [rawApi],
  );

  const fetchMe = useCallback(async () => {
    const r = await rawApi('GET', '/api/auth/me');
    return r.status === 200 ? (r.body as Me) : null;
  }, [rawApi]);
  const loadMe = async () => setMe(await fetchMe());

  useEffect(() => {
    let live = true;
    void fetchMe().then((m) => live && setMe(m));
    return () => {
      live = false;
    };
  }, [fetchMe]);

  // The open high-severity exceptions of the last week, beside Exceptions in the menu (owner answer 5 to W1-20).
  const [openHigh, setOpenHigh] = useState(0);
  const seesReports = me?.permissions.includes('reports.view') ?? false;
  useEffect(() => {
    if (!seesReports) return;
    let live = true;
    // The raw API: the screen's own calls notice an ended session (D-155).
    void rawApi('GET', '/api/reports/exceptions/open-count').then((r) => {
      if (live && r.status === 200) setOpenHigh((r.body as { high: number }).high);
    });
    return () => {
      live = false;
    };
  }, [rawApi, seesReports, route]);

  // The person's theme wins over this browser's copy once they are known (W2-07); signed out, the copy stays.
  const theme = me?.theme;
  useEffect(() => {
    if (theme) applyTheme(theme);
  }, [theme]);
  const [themeNotSaved, setThemeNotSaved] = useState(false);
  // Opening (W2-44, D-153): the frame in grey once the sign-in check has taken 250 ms, then for at least 300 ms.
  const booting = useHeld(me === undefined);

  // An AI app's sign-in (D-133): its own page, whether or not someone is signed in to the back office here.
  if (route.screen === 'connect')
    return <ConnectScreen api={rawApi} params={queryOf(window.location.hash)} />;
  if (booting) return <BootSkeleton />;
  if (me === undefined) return null;
  // A sign-in opens the person's first screen (the owner's Dashboard, D-118), not the screen the address still names
  // from before signing out; a reload while signed in keeps its place, and so does signing in after a session ended.
  const signedIn = (m: Me) => {
    if (!sessionEnded) navigate('');
    setSessionEnded(false);
    setMe(m);
  };
  if (me === null)
    return (
      <LoginScreen
        api={rawApi}
        onSignedIn={signedIn}
        notice={sessionEnded ? t('login.sessionEnded') : undefined}
      />
    );
  if (me.mustChangePassword) return <PasswordScreen api={api} onChanged={() => void loadMe()} />;

  const signOut = async () => {
    await rawApi('POST', '/api/auth/logout');
    notify.clear();
    setMe(null);
  };
  // A choice shows at once and is then saved for the person's other computers; a failed save keeps it here (W2-07).
  const chooseTheme = async (next: Theme) => {
    applyTheme(next);
    setMe({ ...me, theme: next });
    const r = await api('PUT', '/api/users/me/settings', { theme: next });
    setThemeNotSaved(r.status !== 204);
  };
  const shown = screenFor(route, me.permissions);
  const badges = { reports: seesReports ? openHigh : 0 };

  return (
    <ShopDatesProvider value={{ locale: me.locale, timeZone: me.timeZone }}>
      <PrintProvider value={{ shopName: me.shopName ?? '', userName: me.user.fullName }}>
        <Shell
          fullName={me.user.fullName}
          username={me.user.username}
          permissions={me.permissions}
          route={shown ?? route}
          onSignOut={() => void signOut()}
          badges={badges}
          theme={me.theme ?? 'system'}
          onTheme={(next) => void chooseTheme(next)}
          themeNotSaved={themeNotSaved}
        >
          {/* A screen that fails shows the error screen in its place, not a blank page; the menu stays (W2-17). */}
          <ScreenGuard at={JSON.stringify(route)}>
            {shown === null ? (
              <PageHeader title={t('app.title')} help={t('home.nothing')} />
            ) : shown.screen === 'dashboard' ? (
              <DashboardScreen api={api} />
            ) : shown.screen === 'reportsHome' ? (
              <ReportsHomeScreen permissions={me.permissions} badges={badges} />
            ) : shown.screen === 'trialBalance' ? (
              <TrialBalanceScreen api={api} />
            ) : shown.screen === 'profitLoss' ? (
              <ProfitLossScreen api={api} />
            ) : shown.screen === 'balanceSheet' ? (
              <BalanceSheetScreen api={api} />
            ) : shown.screen === 'cashBook' ? (
              <CashBookScreen api={api} />
            ) : shown.screen === 'dayBook' ? (
              <DayBookScreen api={api} />
            ) : shown.screen === 'expensesReport' ? (
              <ExpensesScreen api={api} />
            ) : shown.screen === 'person' ? (
              <PersonScreen key={shown.id} api={api} id={shown.id} permissions={me.permissions} />
            ) : shown.screen === 'counters' ? (
              <CountersScreen api={api} />
            ) : shown.screen === 'aiConnections' ? (
              <AiConnectionsScreen api={api} permissions={me.permissions} />
            ) : shown.screen === 'shopSettings' ? (
              <ShopSettingsScreen api={api} />
            ) : shown.screen === 'dayReconciliation' ? (
              <DayReconciliationScreen api={api} />
            ) : shown.screen === 'cashVariance' ? (
              <CashVarianceScreen api={api} />
            ) : shown.screen === 'salesRegister' ? (
              <SalesRegisterScreen api={api} permissions={me.permissions} />
            ) : shown.screen === 'overridesReport' ? (
              <OverridesScreen api={api} permissions={me.permissions} />
            ) : shown.screen === 'voidsReturns' ? (
              <VoidsReturnsScreen api={api} permissions={me.permissions} />
            ) : shown.screen === 'stockReport' ? (
              <StockReportScreen api={api} />
            ) : shown.screen === 'stockAt' ? (
              <StockAtScreen api={api} />
            ) : shown.screen === 'stockMovement' ? (
              <StockMovementScreen api={api} />
            ) : shown.screen === 'stockLedger' ? (
              <StockLedgerScreen api={api} />
            ) : shown.screen === 'reorder' ? (
              <ReorderScreen api={api} />
            ) : shown.screen === 'deadStock' ? (
              <DeadStockScreen api={api} />
            ) : shown.screen === 'inventoryAnalysis' ? (
              <InventoryAnalysisScreen api={api} />
            ) : shown.screen === 'salesProfit' ? (
              <SalesProfitScreen api={api} />
            ) : shown.screen === 'purchaseRegister' ? (
              <PurchaseRegisterScreen api={api} />
            ) : shown.screen === 'rates' ? (
              <RatesScreen api={api} />
            ) : shown.screen === 'salesOverTime' ? (
              <SalesOverTimeScreen api={api} />
            ) : shown.screen === 'partnerLedger' ? (
              <PartnerLedgerScreen api={api} />
            ) : shown.screen === 'statements' ? (
              <StatementsScreen api={api} />
            ) : shown.screen === 'balanceTrend' ? (
              <BalanceTrendScreen api={api} />
            ) : shown.screen === 'overdue' ? (
              <OverdueScreen api={api} />
            ) : shown.screen === 'overLimit' ? (
              <OverLimitScreen api={api} />
            ) : shown.screen === 'collections' ? (
              <CollectionsScreen api={api} />
            ) : shown.screen === 'userActivity' ? (
              <UserActivityScreen api={api} />
            ) : shown.screen === 'cashFlow' ? (
              <CashFlowScreen api={api} />
            ) : shown.screen === 'ageing' ? (
              <AgeingScreen api={api} />
            ) : shown.screen === 'exceptions' ? (
              <ExceptionsScreen api={api} permissions={me.permissions} />
            ) : shown.screen === 'trace' ? (
              <TraceScreen key={shown.number ?? ''} api={api} number={shown.number} />
            ) : shown.screen === 'items' ? (
              <ItemsScreen api={api} />
            ) : shown.screen === 'item' ? (
              <ItemPage key={shown.id} api={api} id={shown.id} />
            ) : shown.screen === 'itemEdit' ? (
              <ItemEditScreen key={shown.id} api={api} id={shown.id} />
            ) : shown.screen === 'newItem' ? (
              <NewItemScreen api={api} />
            ) : shown.screen === 'categories' ? (
              <CategoriesScreen api={api} />
            ) : shown.screen === 'labels' ? (
              <LabelsScreen
                key={JSON.stringify(shown.source)}
                api={api}
                source={shown.source}
                permissions={me.permissions}
              />
            ) : shown.screen === 'bills' ? (
              <BillsScreen api={api} />
            ) : shown.screen === 'heldBills' ? (
              <HeldBillsScreen api={api} permissions={me.permissions} />
            ) : shown.screen === 'heldBill' ? (
              <HeldBillScreen key={shown.id} api={api} id={shown.id} permissions={me.permissions} />
            ) : shown.screen === 'returns' ? (
              <SalesReturnsScreen api={api} />
            ) : shown.screen === 'bill' ? (
              <BillScreen key={shown.number} api={api} number={shown.number} />
            ) : shown.screen === 'correctBill' ? (
              <CorrectBillScreen key={shown.number} api={api} number={shown.number} />
            ) : shown.screen === 'customers' ? (
              <CustomersScreen api={api} />
            ) : shown.screen === 'customer' ? (
              <CustomerScreen
                key={shown.id}
                api={api}
                id={shown.id}
                reports={me.permissions.includes('reports.view')}
              />
            ) : shown.screen === 'fitters' ? (
              <FittersScreen api={api} />
            ) : shown.screen === 'fitter' ? (
              <FitterScreen key={shown.id} api={api} id={shown.id} />
            ) : shown.screen === 'suppliers' ? (
              <SuppliersScreen api={api} />
            ) : shown.screen === 'supplier' ? (
              <SupplierScreen
                key={shown.id}
                api={api}
                id={shown.id}
                reports={me.permissions.includes('reports.view') && me.permissions.includes('cost.view')}
              />
            ) : shown.screen === 'receipts' ? (
              <ReceiptsScreen api={api} />
            ) : shown.screen === 'receipt' ? (
              <ReceiptScreen key={shown.id} api={api} id={shown.id} />
            ) : shown.screen === 'purchaseReturns' ? (
              <ReturnsScreen api={api} />
            ) : shown.screen === 'purchaseReturn' ? (
              <ReturnScreen key={shown.id} api={api} id={shown.id} />
            ) : shown.screen === 'transfers' ? (
              <TransfersScreen api={api} />
            ) : shown.screen === 'transfer' ? (
              <TransferScreen key={shown.id} api={api} id={shown.id} />
            ) : shown.screen === 'adjustments' ? (
              <AdjustmentsScreen api={api} />
            ) : shown.screen === 'adjustment' ? (
              <AdjustmentScreen key={shown.id} api={api} id={shown.id} />
            ) : shown.screen === 'stockCard' ? (
              <StockCardScreen key={shown.itemId ?? ''} api={api} itemId={shown.itemId ?? null} />
            ) : shown.screen === 'transferNeeded' ? (
              <TransferNeededScreen api={api} />
            ) : shown.screen === 'salesSettings' ? (
              <SalesSettingsScreen api={api} />
            ) : shown.screen === 'stockSettings' ? (
              <StockSettingsScreen api={api} />
            ) : shown.screen === 'customerPayments' ? (
              <MoneyListScreen
                key="customer_receipt"
                api={api}
                list="customer_receipt"
                parties={mayOpen('customer', me.permissions)}
              />
            ) : shown.screen === 'supplierPayments' ? (
              <MoneyListScreen
                key="supplier_payment"
                api={api}
                list="supplier_payment"
                parties={mayOpen('supplier', me.permissions)}
              />
            ) : shown.screen === 'expenses' ? (
              <MoneyListScreen key="expense" api={api} list="expense" />
            ) : shown.screen === 'fundTransfers' ? (
              <MoneyListScreen key="fund_transfer" api={api} list="fund_transfer" />
            ) : shown.screen === 'vouchers' ? (
              <MoneyListScreen key="journal_voucher" api={api} list="journal_voucher" />
            ) : shown.screen === 'accountingDocument' ? (
              <DocumentScreen key={`${shown.type}/${shown.id}`} api={api} type={shown.type} id={shown.id} />
            ) : shown.screen === 'voucher' ? (
              <VoucherScreen key={shown.id} api={api} id={shown.id} />
            ) : shown.screen === 'periods' ? (
              <PeriodsScreen api={api} />
            ) : shown.screen === 'accounts' ? (
              <AccountsScreen api={api} />
            ) : shown.screen === 'ledger' ? (
              <LedgerScreen key={shown.id} api={api} id={shown.id} />
            ) : shown.screen === 'expenseCategories' ? (
              <ExpenseCategoriesScreen api={api} />
            ) : shown.screen === 'bankAccounts' ? (
              <BankAccountsScreen api={api} />
            ) : shown.screen === 'paymentMethods' ? (
              <PaymentMethodsScreen api={api} />
            ) : (
              <StaffScreen api={api} permissions={me.permissions} />
            )}
          </ScreenGuard>
        </Shell>
      </PrintProvider>
    </ShopDatesProvider>
  );
}
