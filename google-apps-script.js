/**
 * Easy Life Store — Google Apps Script Web App
 * Supports Multi-Tab Routing:
 * - Tab 1: Cam_Grip (TELESIN Fun Shot Magnetic Grip 2 — or first tab in sheet)
 * - Tab 2: Charging_Stopper (Charging Stopper Smart Disconnector)
 * - Tab 3+: Fabric_Color, Gym_Bands, Spray_Mop (الموب الرشّاشة - Easy Home)
 *
 * Spreadsheet ID: 19P3SuIM3-LloA4JzTHAIBTKM9WGT0Q2Q6bkQJLMZli0
 *
 * Provides:
 * 1. doPost: Order submission from website & Telegram bot (/order, auto-reg) -> routed to the correct tab!
 * 2. doGet: Orders fetching for Telegram bot (/summary, /find, duplicate checker)
 */

const SHEET_ID     = '19P3SuIM3-LloA4JzTHAIBTKM9WGT0Q2Q6bkQJLMZli0';
const TAB_CAM_GRIP = 'Cam_Grip';
const TAB_STOPPER  = 'Charging_Stopper';
const TAB_FABRIC   = 'Fabric_Color';
const TAB_GYM      = 'Gym_Bands';
const TAB_SPRAY_MOP = 'Spray_Mop';

/**
 * Resolve which tab to write to.
 * Tab 1 (first sheet) is used for Cam_Grip if a tab named 'Cam_Grip' is not found.
 * If another target tab does not exist, automatically creates it copying the header row from Tab 1.
 */
function resolveSheet(ss, params) {
  const target = String(params.targetTab || params.sheetTarget || params.target || '').toLowerCase();
  const prod = String(params.productName || params['Product Name'] || params.webpageModel || '').toLowerCase();
  const isStopper = target.includes('stopper') || target.includes('charge') || prod.includes('stopper') || prod.includes('شاحن') || prod.includes('فاصل') || prod.includes('charge');
  const isGym = target.includes('gym') || target.includes('band') || prod.includes('gym') || prod.includes('مقاومة') || prod.includes('resistance');
  const isFabric = target.includes('fabric') || prod.includes('fabric') || prod.includes('مناديل');
  const isSprayMop = target.includes('spray') || target.includes('mop') || prod.includes('spray') || prod.includes('موب') || prod.includes('الرشّاشة') || prod.includes('الرشاشة');
  const isCamGrip = !isStopper && !isGym && !isFabric && !isSprayMop;

  const chosenTab = isStopper
    ? TAB_STOPPER
    : (isGym
        ? TAB_GYM
        : (isFabric
            ? TAB_FABRIC
            : (isSprayMop ? TAB_SPRAY_MOP : TAB_CAM_GRIP)));

  let targetSheet = ss.getSheetByName(chosenTab);
  if (!targetSheet && isCamGrip) {
    // Always connect Cam Grip to the first tab of the Google Sheet
    targetSheet = ss.getSheets()[0];
  }
  if (!targetSheet) {
    const baseSheet = ss.getSheets()[0];
    const lastCol = Math.max(1, baseSheet.getLastColumn());
    const headers = baseSheet.getRange(1, 1, 1, lastCol).getValues();
    targetSheet = ss.insertSheet(chosenTab, 1);
    targetSheet.getRange(1, 1, 1, lastCol).setValues(headers);
    targetSheet.getRange(1, 1, 1, lastCol).setFontWeight('bold');
  }
  return {
    sheet: targetSheet,
    isStopper: isStopper,
    isGym: isGym,
    isSprayMop: isSprayMop,
    isCamGrip: isCamGrip,
    tabName: targetSheet ? targetSheet.getName() : chosenTab
  };
}

function doPost(e) {
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);

    // Support both URL-encoded parameters and JSON post body
    let params = e.parameter || {};
    if (e.postData && e.postData.contents) {
      try {
        const json = JSON.parse(e.postData.contents);
        params = Object.assign({}, params, json);
      } catch (err) {}
    }

    // LIVE STORE SETTINGS HANDLER (Mobile Admin App)
    const action = String(params.action || '').toLowerCase();
    if (action === 'save_settings' || action === 'savesettings') {
      const product = String(params.product || 'stopper').toLowerCase();
      const settingsStr = typeof params.settings === 'object' ? JSON.stringify(params.settings) : String(params.settings || '');
      if (settingsStr) {
        PropertiesService.getScriptProperties().setProperty('store_settings_' + product, settingsStr);
      }
      return jsonResponse({ status: 'success', product: product, message: 'Settings saved successfully' });
    }

    const { sheet, isStopper, isGym, isSprayMop, isCamGrip, tabName } = resolveSheet(ss, params);

    if (!sheet) {
      return jsonResponse({ status: 'error', message: 'Target sheet not found' });
    }

    // Generate unique Order ID if not provided
    const orderId = params.orderId || ((isStopper ? 'CS-' : (isGym ? 'GB-' : (isSprayMop ? 'SM-' : (isCamGrip ? 'CG-' : 'FC-')))) + Date.now().toString().slice(-8));

    // Cairo timestamp
    const now  = new Date();
    const date = Utilities.formatDate(now, 'Africa/Cairo', 'yyyy-MM-dd HH:mm:ss');

    const qty = parseInt(params.quantity || params.qty) || 1;
    const defaultPrice = isStopper
      ? (qty === 1 ? 850 : (qty === 2 ? 1500 : (qty === 3 ? 2150 : qty * 700)))
      : (isGym
          ? (qty === 1 ? 599 : (qty === 2 ? 999 : qty * 499))
          : (isSprayMop
              ? (qty === 1 ? 399 : (qty === 2 ? 699 : 699 + (qty - 2) * 350))
              : (isCamGrip
                  ? (qty * 3500)
                  : (qty === 1 ? 350 : (qty === 2 ? 590 : (qty === 3 ? 799 : qty * 260))))));
    let price = parseInt(params.totalCost || params.price || params.orderTotalCost) || defaultPrice;
    if (isGym && (price === 350 || price === 590 || price === 799 || price < 500)) {
      price = defaultPrice;
    }

    // Resolve Webpage Model
    let rawModel = params.webpageModel || params['Webpage Model'] || params.model || params.orderType || '';
    let webpageModel = 'AI Funnel';
    if (rawModel) {
      const lower = String(rawModel).trim().toLowerCase();
      if (lower.includes('messenger') || lower.includes('ماسنجر')) {
        webpageModel = 'Messenger';
      } else if (lower.includes('whatsapp') || lower.includes('واتساب')) {
        webpageModel = 'WhatsApp';
      } else if (lower.includes('missing') || lower.includes('مفقود')) {
        webpageModel = 'Missing Order';
      } else if (lower.includes('funnel') || lower.includes('ai') || lower.includes('website')) {
        webpageModel = 'AI Funnel';
      } else {
        webpageModel = String(rawModel).trim();
      }
    }

    const name    = params.name || params['Full Name'] || params.fullName || '';
    const phone   = params.phone || params['Phone'] || params['Phone Number'] || '';
    const city    = params.city || params['City'] || '';
    const address = params.address || params['Address'] || '';
    const adset   = params.adset || params.extraData || params['Extra Data'] || '';
    const utmSource = params.utmSource || params['UTM Source'] || (adset ? 'Facebook Ads' : (webpageModel === 'Messenger' ? 'Messenger' : 'Direct'));
    const utmCampaign = params.utmCampaign || params['UTM Campaign'] || '';

    const paymentStatus = params.paymentStatus || params['Payment Status'] || (params.paymentMethod && String(params.paymentMethod).includes('Paymob') ? 'Paid' : 'COD');
    const paymentMethod = params.paymentMethod || params['Payment Method'] || (paymentStatus === 'Paid' ? 'Paymob (Online)' : 'COD');

    // Read header row from sheet to map dynamically
    const lastCol = Math.max(1, sheet.getLastColumn());
    const headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    const lastRow = sheet.getLastRow();

    // 1. If updating an existing Pending order to Paid (or updating status by Order ID)
    let statusColIdx = -1;
    let orderIdColIdx = -1;

    headerRow.forEach((col, idx) => {
      const c = String(col).trim().toLowerCase();
      if (c.includes('payment status') || c.includes('حالة الدفع') || (idx === 1 && (c.includes('status') || c.includes('payment') || c.includes('حالة')))) {
        statusColIdx = idx + 1;
      }
      if (c.includes('order id') || c.includes('رقم الطلب')) {
        orderIdColIdx = idx + 1;
      }
    });

    if (lastRow > 1 && orderIdColIdx > 0 && statusColIdx > 0 && orderId) {
      const scanCount = Math.min(60, lastRow - 1);
      const scanRange = sheet.getRange(lastRow - scanCount + 1, orderIdColIdx, scanCount, 1).getValues();
      for (let k = scanRange.length - 1; k >= 0; k--) {
        if (String(scanRange[k][0]).trim() === String(orderId).trim()) {
          const targetRow = (lastRow - scanCount + 1) + k;
          sheet.getRange(targetRow, statusColIdx).setValue(paymentStatus);
          return jsonResponse({
            status: 'updated',
            message: 'Order ' + orderId + ' payment status updated to ' + paymentStatus,
            orderId: orderId,
            row: targetRow
          });
        }
      }
    }

    const newRow = new Array(headerRow.length).fill('');

    // Map each column by header name
    const prodName = params.productName || params['Product Name'] || (isStopper ? 'فاصل الشحن الذكي Charging Stopper' : (isSprayMop ? 'الموب الرشّاشة (Spray Mop) - Easy Home' : (isCamGrip ? 'TELESIN Fun Shot Magnetic Grip 2 (White)' : 'مناديل سحب الألوان وحماية الغسيل (Fabric Color Absorber)')));

    headerRow.forEach((colName, index) => {
      const h = String(colName).trim().toLowerCase();

      if (h.includes('webpage model') || h.includes('order type') || h.includes('نوع') || h === 'model') {
        newRow[index] = webpageModel;
      } else if (h.includes('payment status') || h.includes('pyment status') || h.includes('حالة الدفع') || (index === 1 && (h.includes('status') || h.includes('payment') || h.includes('حالة')))) {
        newRow[index] = paymentStatus;
      } else if (h.includes('payment method') || h.includes('طريقة الدفع')) {
        newRow[index] = paymentMethod;
      } else if (h.includes('product name') || h.includes('اسم المنتج') || (h.includes('منتج') && !h.includes('كمية') && !h.includes('سعر') && !h.includes('تكلفة'))) {
        newRow[index] = prodName;
      } else if (h.includes('product variant')) {
        newRow[index] = qty + ' قطع';
      } else if (h.includes('product total cost')) {
        newRow[index] = price;
      } else if (h.includes('order total cost') || h.includes('إجمالي') || h.includes('اجمالي')) {
        newRow[index] = price;
      } else if (h.includes('shipping cost') || h.includes('شحن')) {
        newRow[index] = 0;
      } else if (h.includes('product quantity') || h.includes('كمية') || h.includes('عدد')) {
        newRow[index] = qty;
      } else if (h.includes('client name') || h.includes('الاسم') || h === 'name' || h === 'full name') {
        newRow[index] = name;
      } else if (h.includes('phone') || h.includes('تليفون') || h.includes('موبايل') || h.includes('هاتف')) {
        newRow[index] = phone;
      } else if (h.includes('city') || h.includes('محافظة') || h.includes('المحافظة')) {
        newRow[index] = city;
      } else if (h.includes('address') || h.includes('عنوان') || h.includes('العنوان')) {
        newRow[index] = address;
      } else if (h.includes('utm campaign') || h.includes('campaign')) {
        newRow[index] = utmCampaign;
      } else if (h.includes('utm source') || h.includes('source')) {
        newRow[index] = utmSource;
      } else if (h.includes('order id') || h.includes('رقم الطلب')) {
        newRow[index] = orderId;
      } else if (h.includes('date') || h.includes('التاريخ') || h.includes('وقت')) {
        newRow[index] = date;
      } else if (h.includes('sku') || h.includes('كود')) {
        newRow[index] = isStopper ? 'CS-007' : (isGym ? 'GB-001' : (isSprayMop ? 'SM-001' : (isCamGrip ? 'CG-001' : 'FABRIC-001')));
      } else if (h.includes('extra data 2') || h.includes('ad name')) {
        newRow[index] = params.ad || params.adName || '';
      } else if (h.includes('extra data') || h.includes('adset')) {
        newRow[index] = adset;
      }
    });

    // Check duplicate phone in target sheet within last 20 rows (skip check if paymentStatus is Paid or force is true)
    const cleanPhone = String(phone).replace(/\D/g, '');
    if (cleanPhone.length >= 9 && lastRow > 1 && !params.force && paymentStatus !== 'Paid') {
      let phoneColIdx = -1;
      headerRow.forEach((col, idx) => {
        const c = String(col).trim().toLowerCase();
        if (c.includes('phone') || c.includes('هاتف') || c.includes('تليفون')) phoneColIdx = idx + 1;
      });

      if (phoneColIdx > 0) {
        const checkCount = Math.min(25, lastRow - 1);
        const checkRange = sheet.getRange(lastRow - checkCount + 1, phoneColIdx, checkCount, 1).getValues();
        for (let k = checkRange.length - 1; k >= 0; k--) {
          const existingPhone = String(checkRange[k][0]).replace(/\D/g, '');
          if (existingPhone && existingPhone === cleanPhone) {
            return jsonResponse({
              status: 'duplicate',
              message: 'Phone number already registered recently in ' + tabName,
              orderId: orderId,
              tab: tabName
            });
          }
        }
      }
    }

    // Append order row (column 2 is Payment Status)
    if (headerRow.length === 0 || !headerRow[0]) {
      sheet.appendRow([
        webpageModel, paymentStatus, name, phone, city, address, qty, price, price, 0,
        prodName, qty + ' قطع', orderId, '', date,
        isStopper ? 'CS-007' : (isSprayMop ? 'SM-001' : (isCamGrip ? 'CG-001' : 'FABRIC-001')), adset, '', utmSource, utmCampaign, paymentMethod
      ]);
    } else {
      sheet.appendRow(newRow);
    }

    return jsonResponse({
      status: 'success',
      orderId: orderId,
      tab: tabName,
      product: prodName,
      webpageModel: webpageModel
    });

  } catch (err) {
    return jsonResponse({ status: 'error', message: err.toString() });
  }
}

function doGet(e) {
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const params = (e && e.parameter) || {};
    const action = params.action || '';

    // LIVE STORE SETTINGS HANDLER (Mobile Admin App & Storefronts)
    if (action === 'get_settings' || action === 'getsettings') {
      const product = String(params.product || 'stopper').toLowerCase();
      const props = PropertiesService.getScriptProperties();
      const stored = props.getProperty('store_settings_' + product);
      let settings = null;
      if (stored) {
        try { settings = JSON.parse(stored); } catch (err) {}
      }
      if (!settings) {
        const isStopper = product === 'stopper';
        const isGym = product === 'gym' || product === 'gym-band';
        const isCamGrip = product === 'camgrip' || product === 'cam-grip' || product === 'cam_grip';
        const isSprayMop = product === 'spraymop' || product === 'spray-mop' || product === 'spray_mop';
        settings = isStopper ? {
          mysteryGiftEnabled: false,
          price1: 850,
          price2: 1500,
          priceExit: 1400,
          price3: 2150,
          freeShipping: true,
          urgencyTimerEnabled: true,
          stockCounterEnabled: true,
          stockCount: 12,
          topBannerText: 'عرض اليوم: شحن مجاني وضمان 14 يوم استبدال فوري'
        } : (isCamGrip ? {
          mysteryGiftEnabled: false,
          price1: 3500,
          freeShipping: true,
          shippingFee: 0,
          topBannerText: 'Free Express Shipping Across Egypt — Cash on Delivery After Inspection'
        } : (isSprayMop ? {
          mysteryGiftEnabled: false,
          price1: 399,
          price2: 699,
          freeShipping: true,
          shippingFee: 0,
          topBannerText: 'شحن مجاني لكل محافظات مصر + المعاينة قبل الدفع + ضمان استبدال ١٤ يوم'
        } : (isGym ? {
          mysteryGiftEnabled: false,
          price1: 599,
          price2: 999,
          freeShipping: true,
          urgencyTimerEnabled: true,
          stockCounterEnabled: true,
          stockCount: 18,
          topBannerText: 'عرض حصري: شحن مجاني لجميع محافظات مصر والدفع عند الاستلام بعد المعاينة والفحص!'
        } : {
          mysteryGiftEnabled: false,
          price1: 350,
          price2: 590,
          priceExit: 540,
          price3: 799,
          freeShipping: true,
          urgencyTimerEnabled: true,
          stockCounterEnabled: true,
          stockCount: 15,
          topBannerText: 'عرض التوفير الأكبر: اشترِ عبوتين واحصلي على خصم إضافي وشحن مجاني'
        })));
      }
      return jsonResponse({ status: 'success', product: product, settings: settings });
    }

    // Action: getOrders (used by Telegram bot for /summary, /find, and duplicate checking)
    if (action === 'getOrders') {
      const target = String(params.target || params.tab || '').toLowerCase();

      let sheetsToRead = [];
      if (target === 'stopper') {
        const s = ss.getSheetByName(TAB_STOPPER);
        if (s) sheetsToRead.push({ sheet: s, isStopper: true, isCamGrip: false, name: TAB_STOPPER });
      } else if (target === 'cam_grip' || target === 'camgrip' || target === 'cam-grip') {
        const s = ss.getSheetByName(TAB_CAM_GRIP) || ss.getSheets()[0];
        if (s) sheetsToRead.push({ sheet: s, isStopper: false, isCamGrip: true, name: s.getName() });
      } else if (target === 'fabric') {
        const s = ss.getSheetByName(TAB_FABRIC) || ss.getSheets()[0];
        if (s) sheetsToRead.push({ sheet: s, isStopper: false, isCamGrip: false, name: s.getName() });
      } else if (target === 'spray_mop' || target === 'spraymop' || target === 'spray-mop') {
        const s = ss.getSheetByName(TAB_SPRAY_MOP);
        if (s) sheetsToRead.push({ sheet: s, isStopper: false, isCamGrip: false, isSprayMop: true, name: TAB_SPRAY_MOP });
      } else {
        // Read both tabs (Tab 1 = Cam_Grip / first sheet, Tab 2 = Charging_Stopper)
        const s1 = ss.getSheetByName(TAB_CAM_GRIP) || ss.getSheets()[0];
        if (s1) sheetsToRead.push({ sheet: s1, isStopper: false, isCamGrip: true, name: s1.getName() });
        const s2 = ss.getSheetByName(TAB_STOPPER);
        if (s2 && (!s1 || s2.getName() !== s1.getName())) {
          sheetsToRead.push({ sheet: s2, isStopper: true, isCamGrip: false, name: TAB_STOPPER });
        }
      }

      let allRows = [];
      let totalSheetRows = 0;

      for (let sIdx = 0; sIdx < sheetsToRead.length; sIdx++) {
        const { sheet, isStopper, isCamGrip, name } = sheetsToRead[sIdx];
        const lastRow = sheet.getLastRow();
        const lastCol = sheet.getLastColumn();
        totalSheetRows += lastRow;

        if (lastRow >= 2 && lastCol >= 1) {
          const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
          const startRow = Math.max(2, parseInt(params.startRow, 10) || 2);

          if (lastRow >= startRow) {
            const numRows = (lastRow - startRow) + 1;
            const data = sheet.getRange(startRow, 1, numRows, lastCol).getValues();

            for (let i = 0; i < data.length; i++) {
              const rowData = data[i];
              const rowObj = {
                _rowNumber: startRow + i,
                _tab: name,
                _isStopper: isStopper,
                _isCamGrip: isCamGrip
              };

              for (let j = 0; j < headers.length; j++) {
                const h = headers[j] ? String(headers[j]).trim() : `Col_${j+1}`;
                rowObj[h] = rowData[j];
              }

              allRows.push(rowObj);
            }
          }
        }
      }

      return jsonResponse({
        status: 'ok',
        totalSheetRows: totalSheetRows,
        rows: allRows
      });
    }

    return jsonResponse({
      status: 'ok',
      message: 'Easy Life Multi-Tab API is running'
    });

  } catch (err) {
    return jsonResponse({ status: 'error', message: err.toString() });
  }
}

function jsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
