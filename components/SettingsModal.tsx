import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useStore } from '../store/store';
import {
  X,
  Check,
  Plus,
  Trash2,
  Download,
  Upload,
  RotateCcw,
  Box as BoxIcon,
  Sliders,
  Database,
  ShieldAlert,
  Search,
  FileSpreadsheet,
} from 'lucide-react';
import {
  exportPackingRulesToJson,
  importPackingRulesFromJson,
  type PackingForm,
} from '../model/packingRules';
import {
  exportProductMasterToJson,
  importProductMasterFromJson,
} from '../model/productMaster';
import {
  canonicalizeProductText,
  exportProfileCatalogToExcel,
  isDownlightProduct,
} from '../config/profileCatalog';
import { TEXT_SIZE_PX, type TextSize } from '../config/uiScale';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'general' | 'limits' | 'product-master' | 'packing-rules' | 'profile-catalog';
  defaultFamilyToAdd?: string;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'general',
  defaultFamilyToAdd,
}) => {
  const {
    config,
    updateConfig,
    textSize,
    setTextSize,
    ignoreWarnings,
    setIgnoreWarnings,
    packingRules,
    updatePackingRule,
    addPackingRule,
    deletePackingRule,
    setPackingRules,
    resetPackingRules,
    packingLimits,
    updatePackingLimits,
    resetPackingLimits,
    productMaster,
    updateProductMasterEntry,
    setProductMaster,
    resetProductMaster,
    profileCatalog,
    updateProfileSpec,
    resetProfileCatalog,
    importProfileCatalogExcel,
    showToast,
  } = useStore();

  const [activeTab, setActiveTab] = useState<'general' | 'limits' | 'product-master' | 'packing-rules' | 'profile-catalog'>(initialTab);
  const rulesFileInputRef = useRef<HTMLInputElement>(null);
  const masterFileInputRef = useRef<HTMLInputElement>(null);
  const profileFileInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    dimensionUnit: config.dimensionUnit,
    boxMargin: config.boxMargin,
    volumetricDivisor: config.volumetricDivisor !== null ? String(config.volumetricDivisor) : '',
    ratePerKg: config.ratePerKg !== null ? String(config.ratePerKg) : '',
    companyName: config.companyName,
    packingListPrefix: config.packingListPrefix,
  });

  const [limitsForm, setLimitsForm] = useState({
    maxBoxWeightKg: packingLimits.maxBoxWeightKg,
    weightToleranceKg: packingLimits.weightToleranceKg ?? 1,
    boxWidthCm: packingLimits.boxWidthCm,
    boxHeightCm: packingLimits.boxHeightCm,
    lengthMarginCm: packingLimits.lengthMarginCm,
    sideFoamMm: packingLimits.sideFoamMm ?? 80,
    topBottomFoamMm: packingLimits.topBottomFoamMm ?? 80,
    gapBetweenPiecesMm: packingLimits.gapBetweenPiecesMm ?? 30,
    standardCrossSections: (packingLimits.straightStandardCrossSectionsMm ?? [150, 200, 250]).join(', '),
  });

  const [masterSearch, setMasterSearch] = useState('');
  const [masterStatusFilter, setMasterStatusFilter] = useState<string>('all');

  const [profileSearch, setProfileSearch] = useState('');
  const [profileFilter, setProfileFilter] = useState<string>('all');

  const filteredProfileSpecs = useMemo(() => {
    const qNorm = canonicalizeProductText(profileSearch);
    return profileCatalog.filter((item) => {
      if (qNorm) {
        const itemNorm = canonicalizeProductText(item.profile);
        if (!itemNorm.includes(qNorm) && !itemNorm.replace(/\s+/g, '').includes(qNorm.replace(/\s+/g, ''))) {
          return false;
        }
      }
      if (profileFilter === '50mm') return item.connectorSizeMm === 50;
      if (profileFilter === '75mm') return item.connectorSizeMm === 75;
      if (profileFilter === 'downlight') return isDownlightProduct(item.profile);
      if (profileFilter === 'no-pcs') return item.pcsPerBox === null;
      return true;
    });
  }, [profileCatalog, profileSearch, profileFilter]);

  const [selectedTextSize, setSelectedTextSize] = useState<TextSize>(
    textSize || 'medium',
  );

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setLimitsForm({
        maxBoxWeightKg: packingLimits.maxBoxWeightKg,
        weightToleranceKg: packingLimits.weightToleranceKg ?? 1,
        boxWidthCm: packingLimits.boxWidthCm,
        boxHeightCm: packingLimits.boxHeightCm,
        lengthMarginCm: packingLimits.lengthMarginCm,
        sideFoamMm: packingLimits.sideFoamMm ?? 80,
        topBottomFoamMm: packingLimits.topBottomFoamMm ?? 80,
        gapBetweenPiecesMm: packingLimits.gapBetweenPiecesMm ?? 30,
        standardCrossSections: (packingLimits.straightStandardCrossSectionsMm ?? [150, 200, 250]).join(', '),
      });
      if (defaultFamilyToAdd) {
        setActiveTab('packing-rules');
        const exists = packingRules.some(
          (r) => r.family.toUpperCase() === defaultFamilyToAdd.toUpperCase(),
        );
        if (!exists) {
          addPackingRule({
            family: defaultFamilyToAdd.toUpperCase(),
            pcsPerBox: 8,
            boxWidth: 25,
            boxHeight: 25,
            margin: 10,
            keepSectionsTogether: true,
            driversInBox: true,
          });
        }
      }
    }
  }, [isOpen, initialTab, defaultFamilyToAdd]);

  if (!isOpen) return null;

  const handleSaveGeneral = (e: React.FormEvent) => {
    e.preventDefault();
    updateConfig({
      dimensionUnit: form.dimensionUnit,
      boxMargin: Number(form.boxMargin) || 50,
      volumetricDivisor: form.volumetricDivisor ? Number(form.volumetricDivisor) : null,
      ratePerKg: form.ratePerKg ? Number(form.ratePerKg) : null,
      companyName: form.companyName.trim() || 'Light Forms',
      packingListPrefix: form.packingListPrefix.trim() || 'PL',
    });
    setTextSize(selectedTextSize);
    showToast('General settings saved');
    onClose();
  };

  const handleSaveLimits = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedSections = String(limitsForm.standardCrossSections)
      .split(/[,;\s]+/)
      .map((v) => Number(v))
      .filter((v) => Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);
    updatePackingLimits({
      maxBoxWeightKg: Number(limitsForm.maxBoxWeightKg) || 30,
      weightToleranceKg: Number(limitsForm.weightToleranceKg) || 0,
      boxWidthCm: Number(limitsForm.boxWidthCm) || 25,
      boxHeightCm: Number(limitsForm.boxHeightCm) || 25,
      lengthMarginCm: Number(limitsForm.lengthMarginCm) || 10,
      sideFoamMm: Number(limitsForm.sideFoamMm) || 0,
      topBottomFoamMm: Number(limitsForm.topBottomFoamMm) || 0,
      gapBetweenPiecesMm: Number(limitsForm.gapBetweenPiecesMm) || 0,
      straightStandardCrossSectionsMm:
        parsedSections.length > 0 ? parsedSections : [150, 200, 250],
    });
    showToast('Packing limits saved');
  };

  // Product Master filtering
  const qNormMaster = canonicalizeProductText(masterSearch);
  const qMasterTight = qNormMaster.replace(/\s+/g, '');
  const filteredMaster = productMaster.filter((p) => {
    if (masterStatusFilter !== 'all' && p.status !== masterStatusFilter) return false;
    if (qNormMaster) {
      return [p.name, p.catName, p.webName].some((field) => {
        const c = canonicalizeProductText(field || '');
        return c.includes(qNormMaster) || c.replace(/\s+/g, '').includes(qMasterTight);
      });
    }
    return true;
  });

  const okCount = productMaster.filter((p) => p.status === 'OK').length;
  const noWtCount = productMaster.filter((p) => p.status === 'No weight').length;
  const noProfCount = productMaster.filter((p) => p.status === 'No profile').length;
  const noBothCount = productMaster.filter((p) => p.status === 'No profile + no weight').length;

  return (
    <div
      className="modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel bg-surface rounded-xl border border-token shadow-2xl max-w-5xl w-full p-6 flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header with Navigation Tabs */}
        <div className="flex items-center justify-between pb-3 border-b border-token">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <img
                src="./app-logo.png"
                alt="Pack"
                className="h-6 w-6 rounded object-contain shrink-0 shadow-xs"
              />
              <h2 className="text-[17px] font-bold text-main">Settings</h2>
            </div>
            <div className="flex items-center gap-1 bg-surface-2 p-1 rounded-md border border-token flex-wrap">
              <button
                type="button"
                onClick={() => setActiveTab('general')}
                className={`px-3 py-1 text-[13px] font-semibold rounded transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'general'
                    ? 'bg-primary-token text-on-primary shadow-xs'
                    : 'text-muted hover:text-main'
                }`}
              >
                <Sliders size={14} />
                <span>General</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('limits')}
                className={`px-3 py-1 text-[13px] font-semibold rounded transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'limits'
                    ? 'bg-primary-token text-on-primary shadow-xs'
                    : 'text-muted hover:text-main'
                }`}
              >
                <ShieldAlert size={14} />
                <span>Limits</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('product-master')}
                className={`px-3 py-1 text-[13px] font-semibold rounded transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'product-master'
                    ? 'bg-primary-token text-on-primary shadow-xs'
                    : 'text-muted hover:text-main'
                }`}
              >
                <Database size={14} />
                <span>Product Master ({productMaster.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('packing-rules')}
                className={`px-3 py-1 text-[13px] font-semibold rounded transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'packing-rules'
                    ? 'bg-primary-token text-on-primary shadow-xs'
                    : 'text-muted hover:text-main'
                }`}
              >
                <BoxIcon size={14} />
                <span>Packing Rules ({packingRules.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('profile-catalog')}
                className={`px-3 py-1 text-[13px] font-semibold rounded transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'profile-catalog'
                    ? 'bg-primary-token text-on-primary shadow-xs'
                    : 'text-muted hover:text-main'
                }`}
              >
                <FileSpreadsheet size={14} />
                <span>Profile Specs ({profileCatalog.length})</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-main rounded transition-colors cursor-pointer"
            title="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tab 1: General Settings */}
        {activeTab === 'general' && (
          <form onSubmit={handleSaveGeneral} className="space-y-4 my-5 text-[15px] overflow-y-auto pr-1">
            {/* Text Size Setting */}
            <div>
              <label className="block text-main font-semibold mb-1.5 col-header">
                Text Size (Root Scale)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { id: 'compact', label: `Compact (${TEXT_SIZE_PX.compact}px)`, size: 'compact' },
                  { id: 'small', label: `Small (${TEXT_SIZE_PX.small}px)`, size: 'small' },
                  { id: 'medium', label: `Medium (${TEXT_SIZE_PX.medium}px)`, size: 'medium' },
                  { id: 'large', label: `Large (${TEXT_SIZE_PX.large}px)`, size: 'large' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      const size = item.size as TextSize;
                      setSelectedTextSize(size);
                      setTextSize(size);
                    }}
                    className={`btn-base min-h-[38px] text-[13px] font-semibold rounded-md border flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      selectedTextSize === item.size
                        ? 'bg-primary-token text-on-primary border-primary-token shadow-xs'
                        : 'bg-surface text-main border-token hover:bg-surface-2'
                    }`}
                  >
                    {selectedTextSize === item.size && <Check size={14} />}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted mt-1.5">
                Tip: use the − / + control in the top bar to change text size instantly.
              </p>
            </div>

            {/* Warning visibility */}
            <div className="flex items-start justify-between gap-4 p-3 rounded-md border border-token bg-surface-2">
              <div>
                <div className="text-main font-semibold">Ignore warnings</div>
                <p className="text-xs text-muted mt-1">
                  Hide amber notes (weight above 30 kg, oversize hints). Red errors that
                  prevent a valid packing list are always shown.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={ignoreWarnings}
                onClick={() => setIgnoreWarnings(!ignoreWarnings)}
                className={`shrink-0 mt-0.5 w-11 h-6 rounded-full border transition-colors cursor-pointer ${
                  ignoreWarnings
                    ? 'bg-primary-token border-primary-token'
                    : 'bg-surface border-token'
                }`}
                title={ignoreWarnings ? 'Warnings are hidden' : 'Warnings are shown'}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    ignoreWarnings ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Company Name */}
            <div>
              <label className="block text-main font-semibold mb-1 col-header">Company Name</label>
              <input
                type="text"
                value={form.companyName}
                onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))}
                placeholder="Company Name"
                className="input-base w-full"
              />
            </div>

            {/* Dimension Units & Box Margin */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-main font-semibold mb-1 col-header">Dimension Units</label>
                <select
                  value={form.dimensionUnit}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      dimensionUnit: e.target.value as 'mm' | 'cm' | 'in',
                    }))
                  }
                  className="input-base w-full"
                >
                  <option value="mm">Millimeters (mm)</option>
                  <option value="cm">Centimeters (cm)</option>
                  <option value="in">Inches (in)</option>
                </select>
              </div>

              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Box Margin ({form.dimensionUnit})
                </label>
                <input
                  type="number"
                  min="0"
                  value={form.boxMargin}
                  onChange={(e) => setForm((p) => ({ ...p, boxMargin: Number(e.target.value) || 0 }))}
                  className="input-base w-full font-mono"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-token flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="btn-base px-4 py-2 border border-token text-muted hover:text-main"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-base px-5 py-2 bg-primary-token text-on-primary font-bold shadow-xs"
              >
                Save
              </button>
            </div>
          </form>
        )}

        {/* Tab 2: Limits */}
        {activeTab === 'limits' && (
          <form onSubmit={handleSaveLimits} className="space-y-4 my-5 text-[15px] overflow-y-auto pr-1">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Max Box Weight (kg)
                </label>
                <input
                  type="number"
                  min="1"
                  value={limitsForm.maxBoxWeightKg}
                  onChange={(e) =>
                    setLimitsForm((p) => ({ ...p, maxBoxWeightKg: Number(e.target.value) || 0 }))
                  }
                  className="input-base w-full font-mono font-bold"
                />
                <p className="text-xs text-muted mt-1">Default 30 kg. Up to +1 kg tolerance is allowed (amber note).</p>
              </div>

              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Weight Tolerance (kg)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={limitsForm.weightToleranceKg}
                  onChange={(e) =>
                    setLimitsForm((p) => ({
                      ...p,
                      weightToleranceKg: Number(e.target.value) || 0,
                    }))
                  }
                  className="input-base w-full font-mono font-bold"
                />
                <p className="text-xs text-muted mt-1">Default 1 kg. Above cap + tolerance is red (standard 4 pcs/box packs stay amber).</p>
              </div>

              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Length Margin (cm)
                </label>
                <input
                  type="number"
                  min="0"
                  value={limitsForm.lengthMarginCm}
                  onChange={(e) =>
                    setLimitsForm((p) => ({ ...p, lengthMarginCm: Number(e.target.value) || 0 }))
                  }
                  className="input-base w-full font-mono font-bold"
                />
                <p className="text-xs text-muted mt-1">Default 10 cm added to longest piece.</p>
              </div>

              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Standard Box Width (cm)
                </label>
                <input
                  type="number"
                  min="1"
                  value={limitsForm.boxWidthCm}
                  onChange={(e) =>
                    setLimitsForm((p) => ({ ...p, boxWidthCm: Number(e.target.value) || 0 }))
                  }
                  className="input-base w-full font-mono font-bold"
                />
                <p className="text-xs text-muted mt-1">Default 25 cm.</p>
              </div>

              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Standard Box Height (cm)
                </label>
                <input
                  type="number"
                  min="1"
                  value={limitsForm.boxHeightCm}
                  onChange={(e) =>
                    setLimitsForm((p) => ({ ...p, boxHeightCm: Number(e.target.value) || 0 }))
                  }
                  className="input-base w-full font-mono font-bold"
                />
                <p className="text-xs text-muted mt-1">Default 25 cm.</p>
              </div>

              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Outer Foam - Width (mm)
                </label>
                <input
                  type="number"
                  min="0"
                  value={limitsForm.sideFoamMm}
                  onChange={(e) =>
                    setLimitsForm((p) => ({ ...p, sideFoamMm: Number(e.target.value) || 0 }))
                  }
                  className="input-base w-full font-mono font-bold"
                />
                <p className="text-xs text-muted mt-1">
                  Total foam padding across the carton width (both sides combined). Default 40 mm (20 mm each side), the tight pack seen on the real packing lists.
                </p>
              </div>

              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Outer Foam - Height (mm)
                </label>
                <input
                  type="number"
                  min="0"
                  value={limitsForm.topBottomFoamMm}
                  onChange={(e) =>
                    setLimitsForm((p) => ({ ...p, topBottomFoamMm: Number(e.target.value) || 0 }))
                  }
                  className="input-base w-full font-mono font-bold"
                />
                <p className="text-xs text-muted mt-1">
                  Total foam padding above and below the stack combined. Default 40 mm (20 mm above and below).
                </p>
              </div>

              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Foam Between Pieces (mm)
                </label>
                <input
                  type="number"
                  min="0"
                  value={limitsForm.gapBetweenPiecesMm}
                  onChange={(e) =>
                    setLimitsForm((p) => ({ ...p, gapBetweenPiecesMm: Number(e.target.value) || 0 }))
                  }
                  className="input-base w-full font-mono font-bold"
                />
                <p className="text-xs text-muted mt-1">
                  Nominal foam sheet between adjacent profiles. Default 10 mm. Carton length uses 80 mm total end foam (40 mm each end).
                </p>
              </div>

              <div>
                <label className="block text-main font-semibold mb-1 col-header">
                  Standard Cross-sections (mm)
                </label>
                <input
                  type="text"
                  value={limitsForm.standardCrossSections}
                  onChange={(e) =>
                    setLimitsForm((p) => ({ ...p, standardCrossSections: e.target.value }))
                  }
                  className="input-base w-full font-mono font-bold"
                  placeholder="150, 200, 250"
                />
                <p className="text-xs text-muted mt-1">
                  Comma separated. Box W/H snap up to these sizes; larger cartons grow only as needed to fit the real pack.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-token flex justify-between items-center">
              <button
                type="button"
                onClick={() => {
                  resetPackingLimits();
                  setLimitsForm({
                    maxBoxWeightKg: 30,
                    weightToleranceKg: 1,
                    boxWidthCm: 25,
                    boxHeightCm: 25,
                    lengthMarginCm: 10,
                    sideFoamMm: 40,
                    topBottomFoamMm: 40,
                    gapBetweenPiecesMm: 10,
                    standardCrossSections: '150, 200, 250',
                  });
                  showToast('Limits reset to defaults');
                }}
                className="btn-base px-3 py-1.5 border border-token text-muted hover:text-main flex items-center gap-1.5"
              >
                <RotateCcw size={14} />
                <span>Reset to Defaults</span>
              </button>

              <button
                type="submit"
                className="btn-base px-5 py-2 bg-primary-token text-on-primary font-bold shadow-xs"
              >
                Save Limits
              </button>
            </div>
          </form>
        )}

        {/* Tab 3: Product Master */}
        {activeTab === 'product-master' && (
          <div className="flex flex-col flex-1 overflow-hidden my-3">
            {/* Filter buttons & Search Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-token">
              <div className="flex items-center gap-1 flex-wrap">
                {[
                  { id: 'all', label: `All (${productMaster.length})` },
                  { id: 'OK', label: `OK (${okCount})`, color: 'text-success' },
                  { id: 'No weight', label: `No weight (${noWtCount})`, color: 'text-warning' },
                  { id: 'No profile', label: `No profile (${noProfCount})`, color: 'text-warning' },
                  { id: 'No profile + no weight', label: `No both (${noBothCount})`, color: 'text-danger' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMasterStatusFilter(item.id)}
                    className={`btn-base text-xs px-2.5 py-1 rounded border transition-all ${
                      masterStatusFilter === item.id
                        ? 'bg-primary-token text-on-primary border-primary-token font-bold'
                        : 'bg-surface text-main border-token hover:bg-surface-2'
                    }`}
                  >
                    <span className={masterStatusFilter !== item.id ? item.color : ''}>{item.label}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-2 text-muted" />
                  <input
                    type="text"
                    placeholder="Search product..."
                    value={masterSearch}
                    onChange={(e) => setMasterSearch(e.target.value)}
                    className="input-base text-xs pl-8 pr-2 py-1 w-44"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([exportProductMasterToJson(productMaster)], {
                      type: 'application/json',
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'product-master.json';
                    a.click();
                  }}
                  className="btn-base text-xs px-2.5 py-1 border border-token hover:bg-surface-2 flex items-center gap-1"
                >
                  <Download size={13} />
                  <span>Export</span>
                </button>

                <input
                  type="file"
                  ref={masterFileInputRef}
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                      try {
                        const imported = importProductMasterFromJson(ev.target?.result as string);
                        setProductMaster(imported);
                        showToast(`Imported ${imported.length} products`);
                      } catch (err) {
                        alert('Error importing JSON: ' + (err as Error).message);
                      }
                    };
                    reader.readAsText(file);
                    e.target.value = '';
                  }}
                />

                <button
                  type="button"
                  onClick={() => masterFileInputRef.current?.click()}
                  className="btn-base text-xs px-2.5 py-1 border border-token hover:bg-surface-2 flex items-center gap-1"
                >
                  <Upload size={13} />
                  <span>Import</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Reset Product Master to default bundled list?')) {
                      resetProductMaster();
                      showToast('Product Master reset');
                    }
                  }}
                  className="btn-base text-xs px-2.5 py-1 border border-token text-muted hover:text-main"
                  title="Reset to bundled master"
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>

            {/* Product Table */}
            <div className="flex-1 overflow-auto mt-2 border border-token rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-surface-2 text-muted sticky top-0 z-10 font-semibold border-b border-token">
                  <tr>
                    <th className="p-2">Name</th>
                    <th className="p-2">Profile (WxH)</th>
                    <th className="p-2">Length (Nom/Act)</th>
                    <th className="p-2">Kg/m</th>
                    <th className="p-2">Pack Factor</th>
                    <th className="p-2">Driver (kg)</th>
                    <th className="p-2">Extra (kg)</th>
                    <th className="p-2">Rule Cap</th>
                    <th className="p-2">Fixed Box (LxWxH cm)</th>
                    <th className="p-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-token">
                  {filteredMaster.map((p) => (
                    <tr key={p.id} className="hover:bg-surface-2/60">
                      <td className="p-2 font-bold font-mono text-main">
                        <div>{p.name}</div>
                        {p.catName && p.catName !== p.name && (
                          <div className="text-xs text-muted font-normal">{p.catName}</div>
                        )}
                      </td>
                      <td className="p-2 font-mono">
                        {p.widthMm && p.heightMm ? `${p.widthMm} \u00d7 ${p.heightMm} mm` : '-'}
                      </td>
                      <td className="p-2 font-mono">
                        {p.nominalLengthMm || p.actualLengthMm
                          ? `${p.nominalLengthMm ?? '-'} / ${p.actualLengthMm ?? '-'} mm`
                          : '-'}
                      </td>
                      <td className="p-2 font-mono">
                        {p.kgPerNominalMetre !== null ? `${p.kgPerNominalMetre}` : '-'}
                        {p.confirmVariant && (
                          <span className="ml-1 text-warning font-bold" title="Confirm variant">
                            *
                          </span>
                        )}
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          step="0.05"
                          min="0.1"
                          value={p.packFactor}
                          onChange={(e) =>
                            updateProductMasterEntry(p.id, {
                              packFactor: parseFloat(e.target.value) || 1.0,
                            })
                          }
                          className="input-base w-16 py-0.5 px-1 font-mono text-xs text-center"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={p.driverKg}
                          onChange={(e) =>
                            updateProductMasterEntry(p.id, {
                              driverKg: parseFloat(e.target.value) || 0,
                            })
                          }
                          className="input-base w-14 py-0.5 px-1 font-mono text-xs text-center"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={p.extraBoxKg}
                          onChange={(e) =>
                            updateProductMasterEntry(p.id, {
                              extraBoxKg: parseFloat(e.target.value) || 0,
                            })
                          }
                          className="input-base w-14 py-0.5 px-1 font-mono text-xs text-center"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min="1"
                          value={p.pcsPerBoxRuleCap || ''}
                          placeholder="No cap"
                          onChange={(e) =>
                            updateProductMasterEntry(p.id, {
                              pcsPerBoxRuleCap: e.target.value ? parseInt(e.target.value, 10) : null,
                            })
                          }
                          className="input-base w-16 py-0.5 px-1 font-mono text-xs text-center"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          placeholder="e.g. 165x25x25"
                          value={
                            p.customFixedBoxSize
                              ? `${p.customFixedBoxSize.l}x${p.customFixedBoxSize.w}x${p.customFixedBoxSize.h}`
                              : ''
                          }
                          onChange={(e) => {
                            const val = e.target.value.trim();
                            if (!val) {
                              updateProductMasterEntry(p.id, { customFixedBoxSize: null });
                              return;
                            }
                            const parts = val.split(/[xX*]/).map((s) => parseFloat(s.trim()));
                            if (parts.length === 3 && parts.every((n) => !isNaN(n) && n > 0)) {
                              updateProductMasterEntry(p.id, {
                                customFixedBoxSize: { l: parts[0]!, w: parts[1]!, h: parts[2]! },
                              });
                            }
                          }}
                          className="input-base w-24 py-0.5 px-1 font-mono text-xs"
                        />
                      </td>
                      <td className="p-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-xs font-semibold ${
                            p.status === 'OK'
                              ? 'bg-tint-success text-success'
                              : p.status === 'No weight' || p.status === 'No profile'
                              ? 'bg-tint-warning text-warning'
                              : 'bg-tint-danger text-danger'
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 4: Packing Rules */}
        {activeTab === 'packing-rules' && (
          <div className="flex flex-col flex-1 overflow-hidden my-3">
            <div className="flex items-center justify-between pb-3 border-b border-token">
              <span className="text-xs text-muted">
                Define pcs/box, margins, and section packing preferences per product family.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => addPackingRule()}
                  className="btn-base text-xs px-2.5 py-1 bg-primary-token text-on-primary font-bold flex items-center gap-1"
                >
                  <Plus size={13} />
                  <span>Add Rule</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([exportPackingRulesToJson(packingRules)], {
                      type: 'application/json',
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'packing-rules.json';
                    a.click();
                  }}
                  className="btn-base text-xs px-2.5 py-1 border border-token hover:bg-surface-2 flex items-center gap-1"
                >
                  <Download size={13} />
                  <span>Export</span>
                </button>
                <input
                  type="file"
                  ref={rulesFileInputRef}
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                      try {
                        const res = importPackingRulesFromJson(ev.target?.result as string);
                        if (res.success && res.rules) {
                          setPackingRules(res.rules);
                          showToast(`Imported ${res.rules.length} packing rules`);
                        } else {
                          alert('Error importing JSON: ' + (res.error || 'Invalid format'));
                        }
                      } catch (err) {
                        alert('Error importing JSON: ' + (err as Error).message);
                      }
                    };
                    reader.readAsText(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => rulesFileInputRef.current?.click()}
                  className="btn-base text-xs px-2.5 py-1 border border-token hover:bg-surface-2 flex items-center gap-1"
                >
                  <Upload size={13} />
                  <span>Import</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Reset packing rules to seed defaults?')) {
                      resetPackingRules();
                      showToast('Packing rules reset');
                    }
                  }}
                  className="btn-base text-xs px-2.5 py-1 border border-token text-muted hover:text-main"
                  title="Reset to seeds"
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto mt-2 border border-token rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-surface-2 text-muted sticky top-0 z-10 font-semibold border-b border-token">
                  <tr>
                    <th className="p-2">Product Family</th>
                    <th className="p-2 text-center">Pack Form</th>
                    <th className="p-2 text-center">Pcs / Box</th>
                    <th className="p-2 text-center">Pcs / Layer</th>
                    <th className="p-2 text-center">Layers</th>
                    <th className="p-2 text-center">Single-Sec Pcs</th>
                    <th className="p-2 text-center">Box W × H (cm)</th>
                    <th className="p-2 text-center">Margin (cm)</th>
                    <th className="p-2 text-center">Sections Together</th>
                    <th className="p-2 text-center">Drivers In Box</th>
                    <th className="p-2">Fixed Size (LxWxH cm)</th>
                    <th className="p-2 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-token">
                  {packingRules.map((rule, idx) => (
                    <tr key={idx} className="hover:bg-surface-2/60">
                      <td className="p-2">
                        <input
                          type="text"
                          value={rule.family}
                          onChange={(e) => updatePackingRule(idx, { family: e.target.value })}
                          placeholder="Product Family"
                          className="input-base w-32 font-bold py-1 px-2 font-mono text-xs"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <select
                          value={rule.packForm || 'auto'}
                          onChange={(e) =>
                            updatePackingRule(idx, {
                              packForm: e.target.value === 'auto' ? null : (e.target.value as PackingForm),
                            })
                          }
                          className="input-base w-24 py-1 px-1 font-mono text-xs cursor-pointer"
                          title="How this family ships; Auto uses the product seed / drawing shape"
                        >
                          <option value="auto">Auto</option>
                          <option value="straight">Straight</option>
                          <option value="bend">Bend</option>
                          <option value="arc">Arc</option>
                          <option value="ring">Ring</option>
                          <option value="circle">Circle</option>
                          <option value="cylinder">Cylinder</option>
                        </select>
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="number"
                          min="1"
                          value={rule.pcsPerBox}
                          onChange={(e) =>
                            updatePackingRule(idx, { pcsPerBox: parseInt(e.target.value, 10) || 1 })
                          }
                          className="input-base w-16 text-center py-1 px-1 font-mono text-xs"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="number"
                          min="1"
                          value={rule.piecesPerLayer || ''}
                          placeholder="Auto"
                          onChange={(e) =>
                            updatePackingRule(idx, {
                              piecesPerLayer: e.target.value ? parseInt(e.target.value, 10) : null,
                            })
                          }
                          className="input-base w-16 text-center py-1 px-1 font-mono text-xs"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="number"
                          min="1"
                          value={rule.maxLayers || ''}
                          placeholder="Auto"
                          onChange={(e) =>
                            updatePackingRule(idx, {
                              maxLayers: e.target.value ? parseInt(e.target.value, 10) : null,
                            })
                          }
                          className="input-base w-16 text-center py-1 px-1 font-mono text-xs"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="number"
                          min="1"
                          value={rule.singleSectionPcsPerBox || ''}
                          placeholder="Standard"
                          onChange={(e) =>
                            updatePackingRule(idx, {
                              singleSectionPcsPerBox: e.target.value ? parseInt(e.target.value, 10) : null,
                            })
                          }
                          className="input-base w-18 text-center py-1 px-1 font-mono text-xs"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <input
                            type="number"
                            min="1"
                            value={rule.boxWidth}
                            onChange={(e) =>
                              updatePackingRule(idx, { boxWidth: parseInt(e.target.value, 10) || 25 })
                            }
                            className="input-base w-12 text-center py-1 px-1 font-mono text-xs"
                          />
                          <span>×</span>
                          <input
                            type="number"
                            min="1"
                            value={rule.boxHeight}
                            onChange={(e) =>
                              updatePackingRule(idx, { boxHeight: parseInt(e.target.value, 10) || 25 })
                            }
                            className="input-base w-12 text-center py-1 px-1 font-mono text-xs"
                          />
                        </div>
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="number"
                          min="0"
                          value={rule.margin}
                          onChange={(e) =>
                            updatePackingRule(idx, { margin: parseInt(e.target.value, 10) || 0 })
                          }
                          className="input-base w-14 text-center py-1 px-1 font-mono text-xs"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="checkbox"
                          checked={rule.keepSectionsTogether}
                          onChange={(e) =>
                            updatePackingRule(idx, { keepSectionsTogether: e.target.checked })
                          }
                          className="h-4 w-4 rounded accent-primary-token cursor-pointer"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="checkbox"
                          checked={rule.driversInBox}
                          onChange={(e) =>
                            updatePackingRule(idx, { driversInBox: e.target.checked })
                          }
                          className="h-4 w-4 rounded accent-primary-token cursor-pointer"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          placeholder="e.g. 165x25x25"
                          value={
                            rule.fixedBoxSize
                              ? `${rule.fixedBoxSize.l}x${rule.fixedBoxSize.w}x${rule.fixedBoxSize.h}`
                              : ''
                          }
                          onChange={(e) => {
                            const val = e.target.value.trim();
                            if (!val) {
                              updatePackingRule(idx, { fixedBoxSize: null });
                              return;
                            }
                            const parts = val.split(/[xX*]/).map((s) => parseFloat(s.trim()));
                            if (parts.length === 3 && parts.every((n) => !isNaN(n) && n > 0)) {
                              updatePackingRule(idx, {
                                fixedBoxSize: { l: parts[0]!, w: parts[1]!, h: parts[2]! },
                              });
                            }
                          }}
                          className="input-base w-24 py-1 px-2 font-mono text-xs"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <button
                          type="button"
                          onClick={() => deletePackingRule(idx)}
                          className="p-1 text-danger hover:bg-tint-danger rounded cursor-pointer"
                          title="Delete rule"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 5: Profile Specifications */}
        {activeTab === 'profile-catalog' && (
          <div className="flex flex-col flex-1 overflow-hidden my-3">
            {/* Filter buttons & Search Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-token">
              <div className="flex items-center gap-1 flex-wrap">
                {[
                  { id: 'all', label: `All (${profileCatalog.length})` },
                  { id: '50mm', label: `50mm (${profileCatalog.filter((p) => p.connectorSizeMm === 50).length})` },
                  { id: '75mm', label: `75mm (${profileCatalog.filter((p) => p.connectorSizeMm === 75).length})` },
                  { id: 'downlight', label: `Downlights (${profileCatalog.filter((p) => isDownlightProduct(p.profile)).length})`, color: 'text-success' },
                  { id: 'no-pcs', label: `No Pcs/Box (${profileCatalog.filter((p) => p.pcsPerBox === null).length})`, color: 'text-warning' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setProfileFilter(item.id)}
                    className={`btn-base text-xs px-2.5 py-1 rounded border transition-all ${
                      profileFilter === item.id
                        ? 'bg-primary-token text-on-primary border-primary-token font-bold'
                        : 'bg-surface text-main border-token hover:bg-surface-2'
                    }`}
                  >
                    <span className={profileFilter !== item.id ? item.color : ''}>{item.label}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-2 text-muted" />
                  <input
                    type="text"
                    placeholder="Search profile..."
                    value={profileSearch}
                    onChange={(e) => setProfileSearch(e.target.value)}
                    className="input-base text-xs pl-8 pr-2 py-1 w-44"
                  />
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    const blob = await exportProfileCatalogToExcel(profileCatalog);
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'profile_specifications.xlsx';
                    a.click();
                    URL.revokeObjectURL(url);
                    showToast('Profile specifications exported to Excel');
                  }}
                  className="btn-base text-xs px-2.5 py-1 border border-token hover:bg-surface-2 flex items-center gap-1"
                  title="Export specifications to Excel (.xlsx)"
                >
                  <Download size={13} />
                  <span>Export (.xlsx)</span>
                </button>

                <input
                  type="file"
                  ref={profileFileInputRef}
                  accept=".xlsx,.xls"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const buffer = await file.arrayBuffer();
                    const res = await importProfileCatalogExcel(buffer);
                    if (res.success) {
                      showToast(`Imported ${res.count} profiles from Excel`, 'success');
                    } else {
                      alert('Error importing Excel: ' + (res.error || 'Unknown error'));
                    }
                    e.target.value = '';
                  }}
                />

                <button
                  type="button"
                  onClick={() => profileFileInputRef.current?.click()}
                  className="btn-base text-xs px-2.5 py-1 border border-token hover:bg-surface-2 flex items-center gap-1"
                  title="Import specifications from Excel (.xlsx)"
                >
                  <Upload size={13} />
                  <span>Import (.xlsx)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Reset Profile Specifications to default bundled list?')) {
                      resetProfileCatalog();
                      showToast('Profile specifications reset to default');
                    }
                  }}
                  className="btn-base text-xs px-2.5 py-1 border border-token text-muted hover:text-main"
                  title="Reset to bundled catalog"
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>

            {/* Profile Table */}
            <div className="flex-1 overflow-auto border border-token rounded mt-3">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-surface-2 sticky top-0 border-b border-token text-muted font-semibold z-10">
                  <tr>
                    <th className="p-2 border-r border-token">Profile Name</th>
                    <th className="p-2 border-r border-token w-44">Connector Size</th>
                    <th className="p-2 border-r border-token w-36">Pcs / Box</th>
                    <th className="p-2 w-48">Type / Standard Box</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-token">
                  {filteredProfileSpecs.map((item) => {
                    const isDl = isDownlightProduct(item.profile);
                    return (
                      <tr key={item.profile} className="hover:bg-surface-2">
                        <td className="p-2 border-r border-token font-mono font-medium text-main">
                          {item.profile}
                        </td>
                        <td className="p-2 border-r border-token">
                          <select
                            value={item.connectorSizeMm !== null ? String(item.connectorSizeMm) : 'none'}
                            onChange={(e) => {
                              const val = e.target.value === 'none' ? null : parseInt(e.target.value, 10);
                              updateProfileSpec(item.profile, { connectorSizeMm: val });
                            }}
                            className="input-base text-xs py-0.5 px-1.5 w-full font-mono"
                          >
                            <option value="none">None / Default (50mm)</option>
                            <option value="50">50mm</option>
                            <option value="75">75mm</option>
                            <option value="60">60mm</option>
                            <option value="100">100mm</option>
                          </select>
                        </td>
                        <td className="p-2 border-r border-token">
                          <input
                            type="number"
                            min="1"
                            max="500"
                            placeholder="No limit"
                            value={item.pcsPerBox ?? ''}
                            onChange={(e) => {
                              const val = e.target.value ? parseInt(e.target.value, 10) : null;
                              updateProfileSpec(item.profile, { pcsPerBox: val });
                            }}
                            className="input-base text-xs py-0.5 px-1.5 w-full font-mono"
                          />
                        </td>
                        <td className="p-2 text-muted">
                          {isDl ? (
                            <span className="badge-chip bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-1.5 py-0.5 text-xs">
                              Downlight (60×60×16 cm)
                            </span>
                          ) : item.connectorSizeMm === 75 ? (
                            <span className="badge-chip bg-blue-500/10 text-blue-400 border border-blue-500/20 px-1.5 py-0.5 text-xs">
                              75mm Connector
                            </span>
                          ) : (
                            <span className="text-xs text-muted">Linear standard</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
