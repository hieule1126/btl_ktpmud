import { textField } from "./document-validation.js";

const productGroups = new Set(["CLEANROOM", "PPE", "PACKAGING", "FILTRATION", "INDUSTRIAL", "SOLDERING_CHEMICALS"]);
export const storageTypes = new Set(["DRY", "TEMPERATURE_CONTROLLED"]);

export const productStorageFields = ["storage_type", "temperature_min", "temperature_max",
  "keep_packaging", "follow_sds", "sds_filename", "sds_sha256", "storage_pending"];
// Only legacy rows without a receipt profile read the former product defaults.
export const receiptStorageColumns = productStorageFields
  .map(field => `IF(st.item_id IS NULL, p.${field}, st.${field}) AS ${field}`).join(", ") + ", st.storage_note";
export const sourceColumns = "src.source_type, src.supplier_document_kind, src.supplier_document_filename, src.supplier_document_sha256, src.director_filename, src.director_sha256";

export function normalizeClassification({ productGroup, isEsd = false } = {}) {
  if (!productGroups.has(productGroup)) throw new Error("Vui lòng chọn nhóm sản phẩm.");
  if (typeof isEsd !== "boolean") throw new Error("Đặc tính ESD không hợp lệ.");
  return { product_group: productGroup, is_esd: isEsd };
}

function parseTemperature(value) {
  if (value === "" || value == null) return null;
  if (!["number", "string"].includes(typeof value) || !/^-?\d{1,3}(\.\d{1,2})?$/.test(String(value))) {
    throw new Error("Nhiệt độ phải trong khoảng -999,99 đến 999,99 °C và có tối đa 2 chữ số thập phân.");
  }
  return Number(value);
}

export function normalizeStorage(input) {
  const { storageType, keepPackaging = false, followSds = false } = input;
  if (!storageTypes.has(storageType)) throw new Error("Chọn chế độ lưu kho cho từng dòng nhập.");
  if ([keepPackaging, followSds].some(value => typeof value !== "boolean")) {
    throw new Error("Yêu cầu bảo quản không hợp lệ.");
  }
  let minimum = null;
  let maximum = null;
  if (storageType === "TEMPERATURE_CONTROLLED") {
    minimum = parseTemperature(input.temperatureMin);
    maximum = parseTemperature(input.temperatureMax);
    if (minimum === null || maximum === null) {
      throw new Error("Nhập cả nhiệt độ tối thiểu và tối đa.");
    } else if (minimum > maximum) {
      throw new Error("Nhiệt độ tối thiểu phải nhỏ hơn hoặc bằng nhiệt độ tối đa.");
    }
  }

  return {
    storage_type: storageType, storage_note: textField(input.storageNote ?? "", "Yêu cầu bảo quản khác", 500) || null,
    temperature_min: minimum, temperature_max: maximum, keep_packaging: keepPackaging,
    follow_sds: followSds
  };
}
