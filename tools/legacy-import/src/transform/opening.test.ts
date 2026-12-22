import compareCostCases from '../../golden/transform/compare-cost.json';
import compareClosingCases from '../../golden/transform/compare-closing.json';
import closingStockCases from '../../golden/transform/closing-stock.json';
import lastCostCases from '../../golden/transform/last-cost.json';
import lastPurchaseCases from '../../golden/transform/last-purchases.json';
import legacyQtyCases from '../../golden/transform/legacy-qty.json';
import openingMovementCases from '../../golden/transform/opening-movements.json';
import openingCostCases from '../../golden/transform/opening-cost.json';
import partyBalanceCases from '../../golden/transform/party-balances.json';
import stockRecordCases from '../../golden/transform/stock-records.json';
import zeroStockCostCases from '../../golden/transform/zero-stock-costs.json';
import { runGolden, type GoldenFile } from '../testing/golden';
import {
  closingStock,
  compareClosing,
  compareCost,
  lastCost,
  lastPurchases,
  latestStockRecords,
  legacyQty,
  openingCost,
  openingMovements,
  partyBalances,
  zeroStockCosts,
  type ClosingStockInput,
  type CompareClosingInput,
  type CompareCostInput,
  type LastCostInput,
  type LastPurchasesInput,
  type OpeningCostInput,
  type OpeningMovementsInput,
  type PartyBalancesInput,
  type StockRecordsInput,
  type ZeroStockCostsInput,
} from './opening';

// The legacy side of the opening balances (migration doc §4, §5, W1-14): pure rules on staged rows (text, as staged),
// so every judgement call is a case that can't regress. The importer reads the dump; Claude reads only reports
// (rule 11).

runGolden(legacyQtyCases as GoldenFile<string>, legacyQty);
runGolden(closingStockCases as GoldenFile<ClosingStockInput>, closingStock);
runGolden(stockRecordCases as GoldenFile<StockRecordsInput>, latestStockRecords);
runGolden(openingCostCases as GoldenFile<OpeningCostInput>, openingCost);
runGolden(partyBalanceCases as GoldenFile<PartyBalancesInput>, partyBalances);
runGolden(lastPurchaseCases as GoldenFile<LastPurchasesInput>, lastPurchases);
runGolden(lastCostCases as GoldenFile<LastCostInput>, lastCost);
runGolden(compareClosingCases as GoldenFile<CompareClosingInput>, compareClosing);
runGolden(openingMovementCases as GoldenFile<OpeningMovementsInput>, openingMovements);
runGolden(compareCostCases as GoldenFile<CompareCostInput>, compareCost);
runGolden(zeroStockCostCases as GoldenFile<ZeroStockCostsInput>, zeroStockCosts);
