import mongoose from 'mongoose';
import httpStatus from 'http-status';
import AppError from '../../errors/AppError';
import { DailyLog } from '../DailyLog/dailyLog.model';
import { Expense } from '../Expense/expense.model';
import { Batch, BatchWorker } from '../Batch/batch.model';
import { Sale } from '../Sale/sale.model';
import { FeedStock } from '../FeedStock/feedStock.model';
import { HealthRecord } from '../HealthRecord/healthRecord.model';
import { Payment } from '../Payment/payment.model';
import { FeedLot, IActivityItem } from './report.interface';

function toObjectId(id: string) {
  try {
    return new mongoose.Types.ObjectId(id);
  } catch (e) {
    return id;
  }
}

async function calculateFifoFeedCost(
  farmId: any,
  targetBatchId?: string,
  dateFrom?: string,
  dateTo?: string
): Promise<{ totalFeedExpense: number; avgCostPerKg: number }> {
  const farmObjectId = toObjectId(farmId as string);

  const feedStockRecords = await FeedStock.find({
    $or: [{ farmId: farmObjectId }, { farmId }],
  }).sort({ date: 1, createdAt: 1 });

  const feedExpenseRecords = await Expense.find({
    $or: [{ farmId: farmObjectId }, { farmId }],
    category: 'feed',
  }).sort({ date: 1, createdAt: 1 });

  const lots: FeedLot[] = [];

  feedStockRecords.forEach((fs) => {
    const costPerKg = fs.totalKg > 0 ? fs.totalCost / fs.totalKg : fs.bagPrice ? fs.bagPrice / 50 : 50;
    lots.push({
      date: fs.date,
      totalKg: fs.totalKg,
      remainingKg: fs.totalKg,
      costPerKg,
    });
  });

  feedExpenseRecords.forEach((fe) => {
    const kg = fe.feedKg || (fe.feedBags ? fe.feedBags * 50 : 0);
    if (kg > 0) {
      const costPerKg = fe.amount / kg;
      lots.push({
        date: fe.date,
        totalKg: kg,
        remainingKg: kg,
        costPerKg,
      });
    }
  });

  lots.sort((a, b) => a.date.localeCompare(b.date));

  if (lots.length === 0) {
    const defaultCostPerKg = 50;
    const logMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
    if (targetBatchId) {
      const bObjId = toObjectId(targetBatchId);
      logMatch.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(targetBatchId) }] }];
    }
    if (dateFrom || dateTo) {
      logMatch.date = {};
      if (dateFrom) logMatch.date.$gte = dateFrom;
      if (dateTo) logMatch.date.$lte = dateTo;
    }
    const logAgg = await DailyLog.aggregate([
      { $match: logMatch },
      { $group: { _id: null, totalKg: { $sum: '$feedGivenKg' } } },
    ]);
    const totalKg = logAgg[0]?.totalKg || 0;
    return {
      totalFeedExpense: Math.round(totalKg * defaultCostPerKg),
      avgCostPerKg: defaultCostPerKg,
    };
  }

  const allFarmLogs = await DailyLog.find({
    $or: [{ farmId: farmObjectId }, { farmId }],
  }).sort({ date: 1, createdAt: 1 });

  const logFifoCosts = new Map<string, number>();
  let currentLotIdx = 0;

  for (const log of allFarmLogs) {
    const logKg = log.feedGivenKg || 0;
    if (logKg <= 0) {
      logFifoCosts.set(String(log._id), 0);
      continue;
    }

    let neededKg = logKg;
    let logCost = 0;

    while (neededKg > 0 && currentLotIdx < lots.length) {
      const currentLot = lots[currentLotIdx];
      if (currentLot.remainingKg <= 0) {
        currentLotIdx++;
        continue;
      }

      const takeKg = Math.min(neededKg, currentLot.remainingKg);
      logCost += takeKg * currentLot.costPerKg;
      currentLot.remainingKg -= takeKg;
      neededKg -= takeKg;

      if (currentLot.remainingKg <= 0) {
        currentLotIdx++;
      }
    }

    if (neededKg > 0) {
      const lastPrice = lots[lots.length - 1]?.costPerKg || 50;
      logCost += neededKg * lastPrice;
    }

    logFifoCosts.set(String(log._id), logCost);
  }

  let filteredTotalCost = 0;
  let filteredTotalKg = 0;

  for (const log of allFarmLogs) {
    let match = true;
    if (targetBatchId) {
      const bStr = String(targetBatchId);
      const logBStr = String(log.batchId);
      if (logBStr !== bStr) match = false;
    }
    if (dateFrom && log.date < dateFrom) match = false;
    if (dateTo && log.date > dateTo) match = false;

    if (match) {
      const cost = logFifoCosts.get(String(log._id)) || 0;
      filteredTotalCost += cost;
      filteredTotalKg += log.feedGivenKg || 0;
    }
  }

  const effectiveAvgCost =
    filteredTotalKg > 0 ? filteredTotalCost / filteredTotalKg : lots[lots.length - 1]?.costPerKg || 50;

  return {
    totalFeedExpense: Math.round(filteredTotalCost),
    avgCostPerKg: Number(effectiveAvgCost.toFixed(2)),
  };
}

const getSummaryReport = async (farmId: string, query: Record<string, unknown>) => {
  const { batchId, from, to } = query;
  const farmObjectId = toObjectId(farmId);

  const logMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
  if (batchId) {
    const bObjId = toObjectId(batchId as string);
    logMatch.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(batchId) }] }];
  }
  if (from || to) {
    logMatch.date = {};
    if (from) logMatch.date.$gte = from;
    if (to) logMatch.date.$lte = to;
  }

  const logAgg = await DailyLog.aggregate([
    { $match: logMatch },
    {
      $group: {
        _id: null,
        totalEggs: { $sum: '$eggCount' },
        totalBrokenEggs: { $sum: '$brokenEggCount' },
        totalDead: { $sum: '$deadCount' },
        totalFeedKg: { $sum: '$feedGivenKg' },
        totalWaterLiters: { $sum: '$waterGivenLiters' },
      },
    },
  ]);

  const logMetrics = logAgg[0] || {
    totalEggs: 0,
    totalBrokenEggs: 0,
    totalDead: 0,
    totalFeedKg: 0,
    totalWaterLiters: 0,
  };

  const allTimeEggAgg = await DailyLog.aggregate([
    { $match: { $or: [{ farmId: farmObjectId }, { farmId }] } },
    { $group: { _id: null, sum: { $sum: '$eggCount' }, brokenSum: { $sum: '$brokenEggCount' } } },
  ]);
  const allTimeEggCount = allTimeEggAgg[0]?.sum || 0;
  const allTimeBrokenCount = allTimeEggAgg[0]?.brokenSum || 0;

  const { totalFeedExpense: calculatedFeedExpense } = await calculateFifoFeedCost(
    farmId,
    batchId ? String(batchId) : undefined,
    from ? String(from) : undefined,
    to ? String(to) : undefined
  );

  const expenseMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
  if (batchId) {
    const bObjId = toObjectId(batchId as string);
    expenseMatch.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(batchId) }] }];
  }
  if (from || to) {
    expenseMatch.date = {};
    if (from) expenseMatch.date.$gte = from;
    if (to) expenseMatch.date.$lte = to;
  }

  const expenseAgg = await Expense.aggregate([
    { $match: expenseMatch },
    {
      $group: {
        _id: '$category',
        total: { $sum: '$amount' },
      },
    },
  ]);

  const costByCategory: Record<string, number> = {
    feed: calculatedFeedExpense,
    medicine: 0,
    labor: 0,
    utility: 0,
    equipment: 0,
    other: 0,
  };

  expenseAgg.forEach((item) => {
    if (item._id && costByCategory[item._id] !== undefined && item._id !== 'feed') {
      costByCategory[item._id] += item.total;
    }
  });

  const healthMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
  if (batchId) {
    const bObjId = toObjectId(batchId as string);
    healthMatch.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(batchId) }] }];
  }
  if (from || to) {
    healthMatch.date = {};
    if (from) healthMatch.date.$gte = from;
    if (to) healthMatch.date.$lte = to;
  }

  const healthAgg = await HealthRecord.aggregate([
    { $match: healthMatch },
    { $group: { _id: null, totalHealthCost: { $sum: '$cost' } } },
  ]);
  const totalHealthCost = healthAgg[0]?.totalHealthCost || 0;
  costByCategory.medicine += totalHealthCost;

  const totalOtherCost = Object.entries(costByCategory)
    .filter(([cat]) => cat !== 'feed')
    .reduce((sum, [, val]) => sum + val, 0);

  const totalCost = calculatedFeedExpense + totalOtherCost;

  const batchMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
  if (batchId) {
    const bObjId = toObjectId(batchId as string);
    batchMatch._id = bObjId;
  } else {
    batchMatch.status = 'active';
  }

  const batches = await Batch.find(batchMatch);
  const totalInitialBirds = batches.reduce((sum, b) => sum + b.initialCount, 0);
  const totalCurrentBirds = batches.reduce((sum, b) => sum + b.currentCount, 0);

  const mortalityRate =
    totalInitialBirds > 0 ? Number(((logMetrics.totalDead / totalInitialBirds) * 100).toFixed(2)) : 0;

  const costPerEgg = logMetrics.totalEggs > 0 ? Number((totalCost / logMetrics.totalEggs).toFixed(2)) : 0;
  const costPerBird = totalCurrentBirds > 0 ? Number((totalCost / totalCurrentBirds).toFixed(2)) : 0;

  const feedStockAgg = await FeedStock.aggregate([
    { $match: { $or: [{ farmId: farmObjectId }, { farmId }] } },
    { $group: { _id: null, totalKg: { $sum: '$totalKg' }, totalBags: { $sum: '$bags' }, totalCost: { $sum: '$totalCost' } } },
  ]);
  const purchasedFeedKg = feedStockAgg[0]?.totalKg || 0;
  const purchasedFeedBags = feedStockAgg[0]?.totalBags || 0;

  const allLogsAgg = await DailyLog.aggregate([
    { $match: { $or: [{ farmId: farmObjectId }, { farmId }] } },
    { $group: { _id: null, totalUsedKg: { $sum: '$feedGivenKg' } } },
  ]);
  const totalUsedFeedKg = allLogsAgg[0]?.totalUsedKg || 0;
  const availableFeedStockKg = Math.max(0, purchasedFeedKg - totalUsedFeedKg);
  const availableFeedStockBags = Number((availableFeedStockKg / 50).toFixed(1));

  const saleMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
  if (batchId) {
    const bObjId = toObjectId(batchId as string);
    saleMatch.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(batchId) }] }];
  }
  if (from || to) {
    saleMatch.date = {};
    if (from) saleMatch.date.$gte = from;
    if (to) saleMatch.date.$lte = to;
  }

  const sales = await Sale.find(saleMatch);
  let totalIncome = 0;
  let totalEggsSold = 0;
  let totalChickensSold = 0;

  sales.forEach((s) => {
    totalIncome += s.totalAmount || 0;
    if (s.items && s.items.length > 0) {
      s.items.forEach((item) => {
        if (item.type === 'egg') totalEggsSold += item.quantity || 0;
        if (item.type === 'chicken') totalChickensSold += item.birdCount || item.quantity || 0;
      });
    } else {
      if (s.itemType === 'egg') totalEggsSold += s.quantity || 0;
      if (s.itemType === 'chicken') totalChickensSold += s.quantity || 0;
    }
  });

  const currentEggCount = Math.max(0, allTimeEggCount - allTimeBrokenCount - totalEggsSold);

  const distinctLogDays = await DailyLog.distinct('date', logMatch);
  const daysCount = Math.max(1, distinctLogDays.length);

  const avgDailyEggs = logMetrics.totalEggs / daysCount;
  const eggLayingRate = totalCurrentBirds > 0 ? Number(((avgDailyEggs / totalCurrentBirds) * 100).toFixed(1)) : 0;

  const avgDailyFeedKg = logMetrics.totalFeedKg / daysCount;
  const feedPerChickenGrams = totalCurrentBirds > 0 ? Math.round((avgDailyFeedKg * 1000) / totalCurrentBirds) : 0;
  const feedPerChickenPercentage = Number(((feedPerChickenGrams / 110) * 100).toFixed(1));

  // Batch-wise current egg stock & feed consumption breakdown
  const batchIds = batches.map((b) => b._id);
  const batchIdVariants = [...batchIds, ...batchIds.map((id) => String(id))];
  const [batchLogAgg, batchSales, feedStockByCatAgg] = await Promise.all([
    DailyLog.aggregate([
      {
        $match: {
          $or: [{ farmId: farmObjectId }, { farmId }],
          batchId: { $in: batchIdVariants },
        },
      },
      {
        $group: {
          _id: '$batchId',
          totalEggs: { $sum: '$eggCount' },
          totalBroken: { $sum: '$brokenEggCount' },
          totalFeedKg: { $sum: '$feedGivenKg' },
        },
      },
    ]),
    Sale.find({
      $or: [{ farmId: farmObjectId }, { farmId }],
      batchId: { $in: batchIdVariants },
    }).select('batchId items itemType quantity'),
    FeedStock.aggregate([
      { $match: { $or: [{ farmId: farmObjectId }, { farmId }] } },
      {
        $lookup: {
          from: 'feedcategories',
          localField: 'feedCategoryId',
          foreignField: '_id',
          as: 'catDoc',
        },
      },
      {
        $group: {
          _id: {
            feedCategoryId: '$feedCategoryId',
            category: '$category',
            catName: { $arrayElemAt: ['$catDoc.name', 0] },
          },
          totalBags: { $sum: '$bags' },
          totalKg: { $sum: '$totalKg' },
        },
      },
    ]),
  ]);

  const logByBatchMap = new Map<string, { totalEggs: number; totalBroken: number; totalFeedKg: number }>();
  batchLogAgg.forEach((row: any) => {
    logByBatchMap.set(String(row._id), {
      totalEggs: row.totalEggs || 0,
      totalBroken: row.totalBroken || 0,
      totalFeedKg: row.totalFeedKg || 0,
    });
  });

  const soldEggsByBatchMap = new Map<string, number>();
  batchSales.forEach((s: any) => {
    const bId = String(s.batchId);
    let eggs = 0;
    if (s.items && s.items.length > 0) {
      s.items.forEach((item: any) => {
        if (item.type === 'egg') eggs += item.quantity || 0;
      });
    } else if (s.itemType === 'egg') {
      eggs += s.quantity || 0;
    }
    soldEggsByBatchMap.set(bId, (soldEggsByBatchMap.get(bId) || 0) + eggs);
  });

  const batchEggStock = batches.map((b) => {
    const bId = String(b._id);
    const logs = logByBatchMap.get(bId) || { totalEggs: 0, totalBroken: 0, totalFeedKg: 0 };
    const sold = soldEggsByBatchMap.get(bId) || 0;
    const currentStock = Math.max(0, logs.totalEggs - logs.totalBroken - sold);
    return {
      batchId: bId,
      batchName: b.name,
      breed: b.breed,
      type: b.type,
      currentStock,
      totalFeedKg: logs.totalFeedKg,
      totalFeedBags: Number((logs.totalFeedKg / 50).toFixed(1)),
    };
  });

  const formatCatLabel = (raw?: string) =>
    raw
      ? raw
          .split('_')
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ')
      : 'General Feed';

  const feedCategoryStock = feedStockByCatAgg.map((row: any) => {
    const catKey = String(row._id?.feedCategoryId || row._id?.category || 'general');
    const label = row._id?.catName || formatCatLabel(row._id?.category);
    return {
      category: catKey,
      label,
      totalBags: Number((row.totalBags || 0).toFixed(1)),
      totalKg: row.totalKg || 0,
    };
  });

  return {
    totalEggs: logMetrics.totalEggs,
    totalBrokenEggs: logMetrics.totalBrokenEggs,
    totalDead: logMetrics.totalDead,
    mortalityRate,
    totalFeedKg: logMetrics.totalFeedKg,
    totalWaterLiters: logMetrics.totalWaterLiters,
    totalCost,
    costByCategory,
    costPerEgg,
    costPerBird,
    allTimeEggCount,
    currentEggCount,
    purchasedFeedKg,
    purchasedFeedBags,
    availableFeedStockKg,
    availableFeedStockBags,
    totalIncome,
    totalEggsSold,
    totalChickensSold,
    totalCurrentBirds,
    eggLayingRate,
    feedPerChickenGrams,
    feedPerChickenPercentage,
    batchEggStock,
    feedCategoryStock,
  };
};

const getDailyReport = async (farmId: string, query: Record<string, unknown>) => {
  const { batchId, from, to } = query;
  const farmObjectId = toObjectId(farmId);

  const logMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
  if (batchId) {
    const bObjId = toObjectId(batchId as string);
    logMatch.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(batchId) }] }];
  }
  if (from || to) {
    logMatch.date = {};
    if (from) logMatch.date.$gte = from;
    if (to) logMatch.date.$lte = to;
  }

  const dailyLogs = await DailyLog.aggregate([
    { $match: logMatch },
    {
      $group: {
        _id: '$date',
        eggCount: { $sum: '$eggCount' },
        brokenEggCount: { $sum: '$brokenEggCount' },
        deadCount: { $sum: '$deadCount' },
        feedGivenKg: { $sum: '$feedGivenKg' },
        waterGivenLiters: { $sum: '$waterGivenLiters' },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const expenseMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
  if (batchId) {
    const bObjId = toObjectId(batchId as string);
    expenseMatch.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(batchId) }] }];
  }
  if (from || to) {
    expenseMatch.date = {};
    if (from) expenseMatch.date.$gte = from;
    if (to) expenseMatch.date.$lte = to;
  }

  const dailyExpenses = await Expense.aggregate([
    { $match: expenseMatch },
    {
      $group: {
        _id: { date: '$date', category: '$category' },
        amount: { $sum: '$amount' },
      },
    },
  ]);

  const saleMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
  if (batchId) {
    const bObjId = toObjectId(batchId as string);
    saleMatch.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(batchId) }] }];
  }
  if (from || to) {
    saleMatch.date = {};
    if (from) saleMatch.date.$gte = from;
    if (to) saleMatch.date.$lte = to;
  }

  const dailySales = await Sale.find(saleMatch);
  const resultMap: Record<string, any> = {};

  dailyLogs.forEach((item) => {
    const d = item._id;
    resultMap[d] = {
      date: d,
      eggCount: item.eggCount,
      brokenEggCount: item.brokenEggCount,
      deadCount: item.deadCount,
      feedGivenKg: item.feedGivenKg,
      waterGivenLiters: item.waterGivenLiters,
      totalExpenses: 0,
      feedExpense: 0,
      medicineExpense: 0,
      laborExpense: 0,
      utilityExpense: 0,
      equipmentExpense: 0,
      otherExpense: 0,
      totalIncome: 0,
      eggSalesRevenue: 0,
      chickenSalesRevenue: 0,
      eggsSold: 0,
      chickensSold: 0,
      netProfit: 0,
    };
  });

  dailyExpenses.forEach((item) => {
    const d = item._id.date;
    const cat = item._id.category;
    const amount = item.amount;

    if (!resultMap[d]) {
      resultMap[d] = {
        date: d,
        eggCount: 0,
        brokenEggCount: 0,
        deadCount: 0,
        feedGivenKg: 0,
        waterGivenLiters: 0,
        totalExpenses: 0,
        feedExpense: 0,
        medicineExpense: 0,
        laborExpense: 0,
        utilityExpense: 0,
        equipmentExpense: 0,
        otherExpense: 0,
        totalIncome: 0,
        eggSalesRevenue: 0,
        chickenSalesRevenue: 0,
        eggsSold: 0,
        chickensSold: 0,
        netProfit: 0,
      };
    }

    resultMap[d].totalExpenses += amount;
    if (cat === 'feed') resultMap[d].feedExpense += amount;
    else if (cat === 'medicine') resultMap[d].medicineExpense += amount;
    else if (cat === 'labor') resultMap[d].laborExpense += amount;
    else if (cat === 'utility') resultMap[d].utilityExpense += amount;
    else if (cat === 'equipment') resultMap[d].equipmentExpense += amount;
    else resultMap[d].otherExpense += amount;
  });

  dailySales.forEach((sale) => {
    const d = sale.date;
    if (!resultMap[d]) {
      resultMap[d] = {
        date: d,
        eggCount: 0,
        brokenEggCount: 0,
        deadCount: 0,
        feedGivenKg: 0,
        waterGivenLiters: 0,
        totalExpenses: 0,
        feedExpense: 0,
        medicineExpense: 0,
        laborExpense: 0,
        utilityExpense: 0,
        equipmentExpense: 0,
        otherExpense: 0,
        totalIncome: 0,
        eggSalesRevenue: 0,
        chickenSalesRevenue: 0,
        eggsSold: 0,
        chickensSold: 0,
        netProfit: 0,
      };
    }

    resultMap[d].totalIncome += sale.totalAmount || 0;

    if (sale.items && sale.items.length > 0) {
      sale.items.forEach((item) => {
        if (item.type === 'egg') {
          resultMap[d].eggSalesRevenue += item.subtotal || 0;
          resultMap[d].eggsSold += item.quantity || 0;
        } else if (item.type === 'chicken') {
          resultMap[d].chickenSalesRevenue += item.subtotal || 0;
          resultMap[d].chickensSold += item.birdCount || item.quantity || 0;
        }
      });
    } else {
      if (sale.itemType === 'egg') {
        resultMap[d].eggSalesRevenue += sale.totalAmount || 0;
        resultMap[d].eggsSold += sale.quantity || 0;
      } else if (sale.itemType === 'chicken') {
        resultMap[d].chickenSalesRevenue += sale.totalAmount || 0;
        resultMap[d].chickensSold += sale.quantity || 0;
      }
    }
  });

  const reportList = Object.values(resultMap).sort((a: any, b: any) => b.date.localeCompare(a.date));
  reportList.forEach((entry: any) => {
    entry.netProfit = entry.totalIncome - entry.totalExpenses;
  });

  return reportList;
};

const getBatchDashboard = async (batchId: string, farmId: string) => {
  if (!mongoose.Types.ObjectId.isValid(batchId)) {
    throw new AppError(httpStatus.NOT_FOUND, 'Batch not found');
  }

  const farmObjectId = toObjectId(farmId);
  const batchObjectId = toObjectId(batchId);

  const batch = await Batch.findOne({
    _id: batchObjectId,
    $or: [{ farmId: farmObjectId }, { farmId }],
  });

  if (!batch) {
    throw new AppError(httpStatus.NOT_FOUND, 'Batch not found');
  }

  const assignments = await BatchWorker.find({
    batchId: batch._id,
    $or: [{ farmId: farmObjectId }, { farmId }],
  }).populate('workerId', 'name email phone role');

  const batchObj: any = batch.toObject();
  const workers = assignments.map((a) => a.workerId).filter(Boolean);
  batchObj.assignedWorkers = workers;
  batchObj.assignedWorkerIds = workers.map((w: any) => String(w._id || w));

  const logs = await DailyLog.find({
    batchId: batch._id,
    $or: [{ farmId: farmObjectId }, { farmId }],
  }).sort({ date: -1 });

  const sales = await Sale.find({
    batchId: batch._id,
    $or: [{ farmId: farmObjectId }, { farmId }],
  }).sort({ date: -1 });

  const expenses = await Expense.find({
    batchId: batch._id,
    $or: [{ farmId: farmObjectId }, { farmId }],
  }).sort({ date: -1 });

  let totalEggs = 0;
  let totalBrokenEggs = 0;
  let totalDead = 0;
  let totalFeedKg = 0;
  let totalWaterLiters = 0;

  logs.forEach((l) => {
    totalEggs += l.eggCount || 0;
    totalBrokenEggs += l.brokenEggCount || 0;
    totalDead += l.deadCount || 0;
    totalFeedKg += l.feedGivenKg || 0;
    totalWaterLiters += l.waterGivenLiters || 0;
  });

  let totalIncome = 0;
  let totalEggsSold = 0;
  let totalChickensSold = 0;

  sales.forEach((s) => {
    totalIncome += s.totalAmount || 0;
    if (s.items && s.items.length > 0) {
      s.items.forEach((item) => {
        if (item.type === 'egg') totalEggsSold += item.quantity || 0;
        if (item.type === 'chicken') totalChickensSold += item.birdCount || item.quantity || 0;
      });
    } else {
      if (s.itemType === 'egg') totalEggsSold += s.quantity || 0;
      if (s.itemType === 'chicken') totalChickensSold += s.quantity || 0;
    }
  });

  let otherExpenses = 0;
  const costByCategory: Record<string, number> = {
    feed: 0,
    medicine: 0,
    labor: 0,
    utility: 0,
    equipment: 0,
    other: 0,
  };

  expenses.forEach((e) => {
    const amt = e.amount || 0;
    const cat = e.category || 'other';
    if (cat !== 'feed') {
      otherExpenses += amt;
      if (costByCategory[cat] !== undefined) {
        costByCategory[cat] += amt;
      } else {
        costByCategory.other += amt;
      }
    }
  });

  const { totalFeedExpense: calculatedFeedExpense } = await calculateFifoFeedCost(farmId, batchId);
  costByCategory.feed = calculatedFeedExpense;
  const grandTotalCost = otherExpenses + calculatedFeedExpense;

  const mortalityRate = batch.initialCount > 0 ? Number(((totalDead / batch.initialCount) * 100).toFixed(2)) : 0;
  const distinctDays = Math.max(1, new Set(logs.map((l) => l.date)).size);
  const avgDailyEggs = totalEggs / distinctDays;
  const eggLayingRate = batch.currentCount > 0 ? Number(((avgDailyEggs / batch.currentCount) * 100).toFixed(1)) : 0;
  const costPerEgg = totalEggs > 0 ? Number((grandTotalCost / totalEggs).toFixed(2)) : 0;

  const latestLog = logs[0];
  const latestLayingRate =
    batch.currentCount > 0 && latestLog
      ? Number((((latestLog.eggCount || 0) / batch.currentCount) * 100).toFixed(1))
      : 0;

  const latestLogSection = {
    date: latestLog?.date || 'N/A',
    totalEggs: latestLog?.eggCount || 0,
    brokenEggs: latestLog?.brokenEggCount || 0,
    layingRate: latestLayingRate,
    feedKg: latestLog?.feedGivenKg || 0,
    feedPerBirdGrams: batch.currentCount > 0 ? Math.round(((latestLog?.feedGivenKg || 0) * 1000) / batch.currentCount) : 0,
    waterLiters: latestLog?.waterGivenLiters || 0,
    deadCount: latestLog?.deadCount || 0,
  };

  const eggSection = {
    totalEggs,
    totalBrokenEggs,
    eggLayingRate,
    goodEggs: Math.max(0, totalEggs - totalBrokenEggs),
  };

  const mortalitySection = {
    totalDead,
    mortalityRate,
    currentCount: batch.currentCount,
    initialCount: batch.initialCount,
  };

  const expenseSection = {
    totalExpenses: grandTotalCost,
    calculatedFeedExpense,
    otherExpenses,
    costByCategory,
    costPerEgg,
    costPerBird: batch.currentCount > 0 ? Number((grandTotalCost / batch.currentCount).toFixed(2)) : 0,
  };

  const sellSection = {
    totalEggsSold,
    totalChickensSold,
  };

  const incomeSection = {
    totalIncome,
    netProfit: totalIncome - grandTotalCost,
  };

  const avgDailyBatchFeedKg = totalFeedKg / distinctDays;
  const foodSection = {
    totalFeedKg,
    totalWaterLiters,
    avgFeedPerChickenGrams: batch.currentCount > 0 ? Math.round((avgDailyBatchFeedKg * 1000) / batch.currentCount) : 0,
  };

  return {
    batch: batchObj,
    assignedWorkers: workers,
    latestLogSection,
    eggSection,
    mortalitySection,
    expenseSection,
    sellSection,
    incomeSection,
    foodSection,
    metrics: {
      totalEggs,
      totalBrokenEggs,
      totalDead,
      totalFeedKg,
      totalWaterLiters,
      totalIncome,
      totalEggsSold,
      totalChickensSold,
      totalExpenses: grandTotalCost,
      netProfit: totalIncome - grandTotalCost,
      mortalityRate,
      eggLayingRate,
      costPerEgg,
    },
    logs,
    sales,
    expenses,
  };
};

const getActivityLog = async (farmId: string) => {
  const [logs, sales, expenses, feedStocks, batches, healthRecords, payments] = await Promise.all([
    DailyLog.find({ farmId })
      .populate('recordedBy', 'name email')
      .populate('batchId', 'name breed')
      .sort({ createdAt: -1 })
      .limit(50),
    Sale.find({ farmId })
      .populate('recordedBy', 'name email')
      .populate('batchId', 'name')
      .populate('customerId', 'name phone')
      .sort({ createdAt: -1 })
      .limit(50),
    Expense.find({ farmId })
      .populate('recordedBy', 'name email')
      .populate('batchId', 'name')
      .populate('workerId', 'name')
      .sort({ createdAt: -1 })
      .limit(50),
    FeedStock.find({ farmId })
      .populate('recordedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(50),
    Batch.find({ farmId }).sort({ createdAt: -1 }).limit(50),
    HealthRecord.find({ farmId })
      .populate('createdBy', 'name email')
      .populate('batchId', 'name')
      .sort({ createdAt: -1 })
      .limit(50),
    Payment.find({ farmId })
      .populate('recordedBy', 'name email')
      .populate('customerId', 'name phone')
      .sort({ createdAt: -1 })
      .limit(50),
  ]);

  const activities: IActivityItem[] = [];

  for (const log of logs) {
    const batchName = (log.batchId as any)?.name || 'Flock';
    const eggText = log.eggCount > 0 ? `${log.eggCount} eggs` : '';
    const feedText = log.feedGivenKg > 0 ? `${log.feedGivenKg}kg feed` : '';
    const deadText = log.deadCount > 0 ? `${log.deadCount} dead` : '';
    const details = [eggText, feedText, deadText].filter(Boolean).join(', ');

    activities.push({
      type: 'log',
      description: `Daily log recorded for ${batchName}${details ? ` (${details})` : ''}`,
      user: (log.recordedBy as any)?.name || 'Worker',
      timestamp: log.createdAt || log.date,
      metadata: { id: log._id, date: log.date, batchName },
    });
  }

  for (const sale of sales) {
    const custName = sale.customerName || (sale.customerId as any)?.name || 'Walk-in Customer';
    activities.push({
      type: 'sale',
      description: `Sale invoice of ৳${sale.totalAmount.toLocaleString()} to ${custName} (${sale.status.toUpperCase()})`,
      user: (sale.recordedBy as any)?.name || 'Staff',
      timestamp: sale.createdAt || sale.date,
      metadata: { id: sale._id, amount: sale.totalAmount, status: sale.status },
    });
  }

  for (const exp of expenses) {
    const catName = exp.category.toUpperCase();
    const batchName = (exp.batchId as any)?.name ? ` for ${(exp.batchId as any).name}` : '';
    activities.push({
      type: 'expense',
      description: `Expense of ৳${exp.amount.toLocaleString()} logged (${catName}${batchName})${exp.note ? `: ${exp.note}` : ''}`,
      user: (exp.recordedBy as any)?.name || 'Staff',
      timestamp: exp.createdAt || exp.date,
      metadata: { id: exp._id, amount: exp.amount, category: exp.category },
    });
  }

  for (const fs of feedStocks) {
    const catFormatted = (fs.category || (fs.feedCategoryId as any)?.name || 'Feed').replace(/_/g, ' ');
    activities.push({
      type: 'feed_stock',
      description: `Feed purchased: ${fs.bags} bags of ${catFormatted} (৳${fs.totalCost?.toLocaleString() || 0})`,
      user: (fs.recordedBy as any)?.name || 'Staff',
      timestamp: fs.createdAt || fs.date,
      metadata: { id: fs._id, bags: fs.bags, totalCost: fs.totalCost },
    });
  }

  for (const b of batches) {
    activities.push({
      type: 'batch',
      description: `Flock created: '${b.name}' (${b.breed}, ${b.initialCount} birds)`,
      user: 'Admin',
      timestamp: b.createdAt || b.startDate,
      metadata: { id: b._id, name: b.name, breed: b.breed, count: b.initialCount },
    });
  }

  for (const h of healthRecords) {
    const batchName = (h.batchId as any)?.name || 'Flock';
    activities.push({
      type: 'health',
      description: `Health record (${h.type.toUpperCase()}) on ${batchName}: ${h.description}`,
      user: (h.createdBy as any)?.name || h.performedBy || 'Vet',
      timestamp: h.createdAt || h.date,
      metadata: { id: h._id, type: h.type },
    });
  }

  for (const p of payments) {
    const custName = p.customerName || (p.customerId as any)?.name || 'Customer';
    activities.push({
      type: 'payment',
      description: `Payment received: ৳${p.amount.toLocaleString()} from ${custName} via ${p.method.toUpperCase()}`,
      user: (p.recordedBy as any)?.name || 'Staff',
      timestamp: p.createdAt || p.date,
      metadata: { id: p._id, amount: p.amount, method: p.method },
    });
  }

  activities.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  return activities.slice(0, 50);
};

const exportLogs = async (farmId: string, query: Record<string, unknown>) => {
  const { batchId, from, to } = query;
  const farmObjectId = toObjectId(farmId);

  const logMatch: any = { $or: [{ farmId: farmObjectId }, { farmId }] };
  if (batchId) {
    const bObjId = toObjectId(batchId as string);
    logMatch.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(batchId) }] }];
  }
  if (from || to) {
    logMatch.date = {};
    if (from) logMatch.date.$gte = from;
    if (to) logMatch.date.$lte = to;
  }

  return await DailyLog.find(logMatch).sort({ date: -1 });
};

export const ReportServices = {
  calculateFifoFeedCost,
  getSummaryReport,
  getDailyReport,
  getBatchDashboard,
  getActivityLog,
  exportLogs,
};
