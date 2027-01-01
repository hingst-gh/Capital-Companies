/**
 * What the browser needs to know about the game itself, apart from any one week: names, units, recipes and the numbers that stand in sentences on the
 * screens. Everything is named here one by one, and only what the screens show is. How the game is balanced stays on the server: input scales,
 * target returns, how rivals price, how buyers react to a price, and how fast machines wear and people learn.
 */
import { tunedRecipes } from '../data/balance.ts';
import { K } from '../data/constants.ts';
import { FEATURE_IDS, FEATURE_RULES, FEATURES } from '../data/features.ts';
import { F, GRADE_NAMES, SHARE } from '../data/finance.ts';
import { isConsumerProduct } from '../data/households.ts';
import { DISTRICT_IDS, groupOf, homeDistrict, LAND, landUnits, suitedDistricts } from '../data/land.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { isStore, merchOf, storesFor } from '../data/retail.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { LaneMode, TerminalKind } from '../data/transport.ts';
import * as E from '../engine/index.ts';
import type { World } from '../engine/index.ts';
import { pick } from './views/plain.ts';

/** A number as the screens print it. The exact one would tell the tuning behind it. One too small for that keeps its first digit. */
const shown = (n: number, digits: number): number => Number(n.toFixed(digits)) || Number(n.toPrecision(1));
const named = <I extends string>(names: Record<I, string>) => (Object.keys(names) as I[]).map((id) => ({ id, name: names[id] }));

function productOf(id: ProductId) {
  const def = RECIPES[id], t = tunedRecipes()[id], ag = def.agriculture, store = isStore(id);
  return {
    ...pick(def, 'id', 'name', 'unitLabel', 'storable'), industry: def.domain,
    /** Households buy it, and the stores that sell it to them. */
    consumer: isConsumerProduct(id), soldIn: storesFor(id),
    /** The building that makes it. A store makes nothing: what it sells is in `sells`. */
    building: {
      name: def.facilityName, store, sells: store ? merchOf(id) : [], landUse: groupOf(id), homeDistrict: homeDistrict(id), districts: suitedDistricts(id), land: landUnits(id, 1),
      /** At level 1 with a normal crew: output a week in milli-units, work hours for one unit, and Employees. `labor` is the index of their tier. */
      output: t.capacityMilli, hoursPerUnit: shown(E.hoursPerUnit(id), 1), crew: t.fteTenths / 10, labor: t.wageTier - 1,
      machine: E.usesMachines(id) ? { product: def.maintenanceOemId, normal: E.normalMachines(id, 1) } : null, features: FEATURE_IDS.filter((f) => E.featureFits(id, f)),
      crop: ag ? { weeks: ag.growthCycleTicks, climates: [...ag.suitableClimates], winterYield: ag.seasonalYieldMultiplier[3] } : null, mine: E.isExtraction(id), renewable: E.isRenewable(id), survey: E.canSurvey(id),
    },
    /** For one unit of it. */
    inputs: t.inputs.map((i) => ({ product: i.productId, qty: shown(i.qty, 2), optional: i.optional })),
  };
}

/** The numbers in the sentences on the screens. Money is in cents, rates are parts of 1, and a year's unless the name says a week's. */
const rules = () => ({
  time: { weeksPerMonth: K.ticksPerMonth, weeksPerQuarter: K.ticksPerQuarter, weeksPerYear: K.ticksPerYear },
  tax: { corporate: K.corpTaxRate, property: K.propertyTaxRate, graceWeeks: K.taxGraceTicks, loanFee: K.taxLoanFee, loanSpread: K.taxLoanSpread },
  work: { hoursPerEmployee: K.hoursPerEmployeeWeek, staffMaxPct: K.staffMaxPct, stanceWage: pick(K.stanceWage, 'budget', 'standard', 'elite'), softwareTopUpMax: K.saasMaxTopUp, loadCap: K.cuCap },
  buildings: {
    buildWeeks: K.buildTicks, saleShare: K.divestRecovery, automationMaxLevel: K.automationMaxLevel, automationHoursCut: K.automationHoursCut, featureWeeks: FEATURE_RULES.buildTicks, featureSlotsMax: FEATURE_RULES.slotsMax,
    standardQuality: K.marketQuality, machineWarnQuality: K.machineWarnQ, searchWeeks: K.prospectTicks, autoSearchAt: K.autoProspectAt, depositTail: K.reserveTailShare, peakerExtra: K.peakerExtra, peakerFuel: K.peakerFuelMult,
  },
  selling: { stockWeeks: K.finishedStockWeeks, directMarkup: K.directMarkupDefault, directHandling: K.directHandlingShare, parcelFeePerM3: K.parcelFeePerM3Cents, parcelHoursPerM3: K.parcelHoursPerM3, marketingFadeAWeek: K.brandDecay, newcomerWeeks: K.aiEntryDelayTicks },
  land: {
    buy: LAND.allowBuy, rent: LAND.allowRent, useIt: LAND.useIt, idleWeeks: LAND.idleWeeks, idleTaxAWeek: LAND.holdingTax, idleRefund: LAND.idleRefund, listWeeks: LAND.listWeeks, saleFee: LAND.sellFee,
    rentYield: LAND.rentYield, rentRiseAWeek: LAND.rentRiseCap, ownShareSurcharge: LAND.ownShareSurcharge, cityUse: LAND.cityUse, bigFind: [...LAND.bigFind],
  },
  freight: {
    perM3Km: K.freightFeePerM3KmCents, capPer100Km: K.bulkFreightSharePer100Km, publicPremium: TRANSPORT.publicPremium - 1,
    lanes: (['sea', 'air'] as LaneMode[]).map((mode) => ({ mode, runningShare: TRANSPORT.lanes[mode].runningShare })),
    terminals: (['port', 'airport'] as TerminalKind[]).map((kind) => ({ kind, name: E.TERMINAL_NAME[kind], district: TRANSPORT.terminals[kind].district })),
  },
  credit: { baseRate: K.baseRate, defaultOverdraftShare: F.defaultOverdraftShare, defaultWeeks: F.defaultWeeks, cureWeeks: F.cureWeeks, windUpWeeks: F.windUpWeeks, autoCreditStart: K.autoCreditStart, autoCreditWarn: K.autoCreditWarn },
  bonds: { lot: F.bondLot, min: F.bondMin, termWeeks: [...F.bondTerms], fee: F.bondFee },
  /** `unit` is how many of the numbers in views and orders make one share. */
  shares: { unit: SHARE, ownershipCap: F.aiOwnershipCap, buyPerWeek: F.buyPerTick, controlPremium: F.controlPremium, tenderMaxPremium: F.tenderMaxPremium },
  founder: { resetLoadShare: K.resetGateRatio },
});

/** The same for everybody in a world, and from one week to the next. */
export function catalogOf(w: World) {
  return {
    products: ALL_PRODUCT_IDS.map(productOf),
    industries: named(E.INDUSTRY_NAMES), districts: DISTRICT_IDS.map((id) => ({ id, name: E.DISTRICT_NAMES[id] })), climates: named(E.CLIMATE_NAMES), spans: named(E.SPAN_NAMES),
    laborTiers: ['General', 'Skilled', 'Degreed'], grades: [...GRADE_NAMES],
    features: FEATURE_IDS.map((id) => ({ id, ...pick(FEATURES[id], 'name', 'blurb'), addedToExpansion: FEATURES[id].costShare })),
    cities: (w.cities ?? []).map((c) => ({ ...pick(c, 'id', 'name', 'kind', 'climate'), coastal: E.isCoastal(c) })),
    rules: rules(),
  };
}
export type Catalog = ReturnType<typeof catalogOf>;
