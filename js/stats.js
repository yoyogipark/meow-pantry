/* 统计计算：库存页和喂养分析页共用。分析页的界面在 src/ui/stats/ */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var Domain = MP.Domain;
  var Stats = MP.Stats = MP.Stats || {};

  function addUnitQuantity(totals, unit, quantity) {
    if (quantity > 0) totals[unit] = Utils.round2((totals[unit] || 0) + quantity);
  }

  function effectStockQuantity(item) {
    var quantity = Number(item.quantity);
    var opened = item.flavors && item.flavors.length
      ? item.flavors.filter(function (flavor) { return Number(flavor.quantity) > 0 && flavor.openedDate; })
      : item.isOpened ? [item] : [];
    var unknown = Boolean(item.isOpened && item.flavors && item.flavors.length && !opened.length);
    opened.forEach(function (entry) {
      var fraction = Number(entry.openRemainFraction);
      if (fraction > 0 && fraction < 1) quantity -= 1 - fraction;
      else unknown = true;
    });
    return { quantity: Math.max(0, quantity), unknown: unknown };
  }

  Stats.effectReserve = function (items) {
    var products = new Map();
    items.forEach(function (item) {
      if (!(Number(item.quantity) > 0)) return;
      var key = Domain.getProductGroupKey(item);
      var product = products.get(key);
      if (!product) {
        product = { item: item, tags: new Set(), units: Object.create(null), unknown: false };
        products.set(key, product);
      }
      (item.effectTags || []).forEach(function (tag) {
        if (typeof tag === 'string' && tag.trim()) product.tags.add(tag.trim());
      });
      var stock = effectStockQuantity(item);
      var unit = item.unit || '件';
      product.units[unit] = (product.units[unit] || 0) + stock.quantity;
      product.unknown = product.unknown || stock.unknown;
    });
    var effects = new Map();
    products.forEach(function (product) {
      product.tags.forEach(function (tag) {
        if (!effects.has(tag)) effects.set(tag, []);
        effects.get(tag).push(product);
      });
    });
    return effects;
  };

  Stats.aggregateUniqueProducts = function (items) {
    var map = {};
    var list = [];
    Domain.archiveStatisticsItems(items || MP.state.items).forEach(function (it) {
      var key = Domain.getProductGroupKey(it);
      var palatability = MP.getItemPalatability(it);
      if (palatability === 'mixed') palatability = '';
      var q = Number(it.quantity) || 0;
      var eaten = q <= 0 ? (Number(it.consumedCount) || Number(it.lastQuantity) || 0) : 0;
      if (!map[key]) {
        map[key] = {
          key: key,
          rep: it,
          category: it.category || 'dry',
          group: MP.getCategoryGroup(it.category),
          brand: (it.brand || '未命名品牌').trim(),
          name: (it.name || '未命名').trim(),
          spec: Utils.formatItemSpec(it),
          unit: it.unit || '件',
          palatability: palatability,
          inStockQty: 0,
          eatenQty: 0,
          discardedCount: 0,
          batchCount: 0,
          totalDays: 0,
          daysUnits: 0
        };
        list.push(map[key]);
      }
      var entry = map[key];
      if (Domain.representsStockBatch(it)) {
        entry.batchCount += 1;
      }
      entry.inStockQty = Utils.round2(entry.inStockQty + q);
      entry.eatenQty = Utils.round2(entry.eatenQty + eaten);
      if (Domain.representsStockBatch(it)) entry.discardedCount += Number(it.discardedCount) || 0;
      if (palatability) entry.palatability = palatability;
      if (MP.getItemImages(it).length && !MP.getItemImages(entry.rep).length) entry.rep = it;
      if (q <= 0) {
        var cDays = it.discardedCount ? null : Utils.calcConsumeDays(it.archivedOpenedDate || it.openedDate, it.finishedDate);
        if (cDays !== null && eaten > 0) {
          entry.totalDays += cDays;
          entry.daysUnits += eaten;
        }
      }
    });
    return list;
  };

  /* 评价一览：同名商品（品牌 + 品名 + 口味）的批次合并成一行，批次从旧到新编号，batches 新批次在前。只改展示，不动数据。 */
  Stats.groupRatingRecords = function (records, tierOrder) {
    var groups = new Map();
    records.forEach(function (record) {
      var key = JSON.stringify([record.brand.toLowerCase(), record.name.toLowerCase(), record.flavor ? String(record.flavor.name || '') : '']);
      var group = groups.get(key);
      if (!group) { group = { key: key, batches: [] }; groups.set(key, group); }
      group.batches.push(record);
    });
    return Array.from(groups.values()).map(function (group) {
      // 入库日期早的在前；日期缺失或相同时，items 里靠后的是更早录入的
      var oldestFirst = group.batches.slice().sort(function (a, b) {
        return (a.entryDate || '').localeCompare(b.entryDate || '') || (b.seq || 0) - (a.seq || 0);
      });
      oldestFirst.forEach(function (record, index) { record.batchNo = index + 1; });
      group.batches = oldestFirst.reverse();
      group.latest = group.batches[0];
      group.previous = group.batches[1] || null;
      group.inStockQty = Utils.round2(group.batches.reduce(function (sum, record) { return sum + record.inStockQty; }, 0));
      group.changed = Boolean(group.previous) && group.latest.palatability !== group.previous.palatability;
      group.batches.forEach(function (record, index) {
        var older = group.batches[index + 1];
        record.trend = group.changed && older && record.palatability !== older.palatability
          ? (tierOrder.indexOf(record.palatability) > tierOrder.indexOf(older.palatability) ? 'down' : 'up') : '';
      });
      return group;
    });
  };

  Stats.ratingRecords = function (items, includeIndependentArchives) {
    var batches = new Map();
    var originals = new Map(items.filter(function (item) { return !item.sourceBatchId; })
      .map(function (item) { return [item.id, item]; }));
    items.forEach(function (item) {
      if (MP.getCategoryGroup(item.category) === 'supplies') return;
      var original = originals.get(item.sourceBatchId);
      if (original && (!includeIndependentArchives || Domain.canFoldStockArchive(item, original))) return;
      var key = Domain.getProductGroupKey(item);
      var group = batches.get(key) || [];
      group.push(item);
      batches.set(key, group);
    });
    var records = [];
    var seqById = new Map(items.map(function (item, index) { return [item.id, index]; }));
    var entryDates = new Map();
    (MP.state.stockHistory || []).forEach(function (entry) {
      if (entry.action !== 'create' && entry.action !== 'restock') return;
      if (!entry.date || (entryDates.has(entry.itemId) && entryDates.get(entry.itemId) <= entry.date)) return;
      entryDates.set(entry.itemId, entry.date);
    });
    batches.forEach(function (group) {
      group.forEach(function (item, index) {
        var flavors = item.flavors && item.flavors.length ? item.flavors : [null];
        flavors.forEach(function (flavor) {
          var rating = flavor ? flavor.palatability : item.palatability;
          var badge = MP.getPalatabilityBadgeInfo({ category: item.category, palatability: rating });
          if (!badge) return;
          records.push({
            rep: item, flavor: flavor, palatability: rating, badge: badge,
            group: MP.getCategoryGroup(item.category), category: item.category,
            brand: (item.brand || '未命名品牌').trim(), name: (item.name || '未命名').trim(),
            spec: Utils.formatItemSpec(item), unit: item.unit || '件',
            inStockQty: flavor ? Number(flavor.quantity) || 0 : Number(item.quantity) || 0,
            eatenQty: Number(item.quantity) > 0 ? Number(item.eatenCount) || 0 : Number(item.consumedCount) || Number(item.lastQuantity) || 0,
            batchLabel: group.length > 1 ? '批次 ' + (index + 1) : '',
            entryDate: entryDates.get(item.sourceBatchId || item.id) || '',
            seq: seqById.get(item.id)
          });
        });
      });
    });
    return records;
  };

  // Pure calculation helper (testable in Node without DOM) for verifying Food vs Supp vs Med separation!
  Stats.computeOverviewMetrics = function (items, logs) {
    var groupTotals = {
      food: { batches: 0, cny: 0, jpy: 0, eatenBatches: 0 },
      supp: { batches: 0, cny: 0, jpy: 0, eatenBatches: 0 },
      med:  { batches: 0, cny: 0, jpy: 0, eatenBatches: 0 },
      supplies: { batches: 0, cny: 0, jpy: 0, eatenBatches: 0 }
    };
    var catStats = {};
    Object.keys(MP.CATEGORIES).forEach(function (k) {
      catStats[k] = {
        group: MP.CATEGORIES[k].group,
        skus: 0,
        stockByUnit: Object.create(null),
        eatenByUnit: Object.create(null),
        durationByUnit: Object.create(null)
      };
    });

    Domain.archiveStatisticsItems(items).forEach(function (it) {
      var q = Number(it.quantity) || 0;
      var ck = catStats[it.category] ? it.category : 'dry';
      if (Utils.isSnackCan(it) && q > 0) {
        // 零食罐：库存并入零食小卡（按包装单位累加），不进湿粮大卡
        catStats.treat.skus += 1;
        addUnitQuantity(catStats.treat.stockByUnit, it.unit || '罐', q);
        if (it.price) {
          if (it.currency === 'JPY') groupTotals.food.jpy += q * Number(it.price);
          else groupTotals.food.cny += q * Number(it.price);
        }
        groupTotals.food.batches += 1;
        return;
      }
      var grp = MP.getCategoryGroup(ck);
      var category = catStats[ck];
      var unit = it.unit || '件';
      if (q > 0) {
        groupTotals[grp].batches += 1;
        if (it.price) {
          if (it.currency === 'JPY') groupTotals[grp].jpy += q * Number(it.price);
          else groupTotals[grp].cny += q * Number(it.price);
        }
        category.skus += 1;
        addUnitQuantity(category.stockByUnit, unit, q);
      } else {
        var used = Domain.archiveConsumedQuantity(it);
        if (!used) return;
        groupTotals[grp].eatenBatches += 1;
        addUnitQuantity(category.eatenByUnit, unit, used);
        var cd = it.discardedCount ? null : Utils.calcConsumeDays(it.archivedOpenedDate || it.openedDate, it.finishedDate);
        if (cd !== null) {
          var duration = category.durationByUnit[unit] || (category.durationByUnit[unit] = { days: 0, quantity: 0 });
          duration.days += cd;
          duration.quantity += used;
        }
      }
    });

    var today = Utils.getTodayStr();
    var cutoffStr = Utils.shiftDaysFromDate(today, -29);
    var foodToday = Utils.getLocalTodayStr();
    var foodCutoff = Utils.shiftDaysFromDate(foodToday, -29);
    var recentLogs = (logs || []).filter(function (lg) {
      if (MP.isFoodCategory(lg.category) && !Domain.getCareType(lg)) return lg.date >= foodCutoff && lg.date <= foodToday;
      return lg.date >= cutoffStr && lg.date <= today;
    });
    var nursingLogs = recentLogs.filter(function (log) { return Domain.getCareType(log) === 'nursing'; });
    var foodLogs = recentLogs.filter(function (log) {
      return MP.getCategoryGroup(log.category) === 'food' && !Domain.getCareType(log);
    });
    var suppLogs = recentLogs.filter(function (log) {
      return MP.getCategoryGroup(log.category) === 'supp' && Domain.getCareType(log) !== 'nursing';
    });
    var medLogs = recentLogs.filter(function (log) {
      return MP.getCategoryGroup(log.category) !== 'supp' && Domain.getCareType(log) === 'medication';
    });

    return {
      groupTotals: groupTotals,
      catStats: catStats,
      recent30: {
        all: recentLogs,
        food: foodLogs,
        supp: suppLogs,
        med: medLogs,
        nursing: nursingLogs
      }
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
