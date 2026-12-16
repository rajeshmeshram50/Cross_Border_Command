/* Supplier Step 2 (Standard Documentation): the screen of the open tab.
 * - GST Scrutiny and Bank Details: the shared Customer panels, saving through useSupplierKyc.
 * - Company DD / Owner KYC / Trade Licence: the segment's required documents (upload a file per row), or,
 *   for an older supplier that has none, its saved manual rows (DdTable / OwnerKycTable / TradeLicenseTable).
 * The data comes from useSupplierKyc and useSupplierSegmentDocs; this file only lays it out. */
import { MasterFieldNote } from '../../../../components/master-kit';
import { BankDetailsPanel, GstScrutinyPanel } from '../../../sales/core-masters/customer/PartyGstBankPanels';
import { KYC_TAB_META, KycDocCard, SegmentRefPanel, segRefDocsOf } from '../../../sales/core-masters/customer/PartyStage2Kyc';
import type { DocSubTab } from '../../../sales/core-masters/customer/partyFormKit';
import { MAP_ROW_ICO } from './supplier-map-kit';
import { IMG_PDF_ACCEPT, IMG_PDF_HINT } from './supplier-wizard-ui';
import { checkSupplierGstin, DdTable, GST_STATUSES, OwnerKycTable, SUPPLIER_GST_CLEAN, supplierBankRules, TradeLicenseTable } from './SupplierKycTables';
import { KYC_CAT, KYC_SUB, type KycTab, type useSupplierKyc } from './useSupplierKyc';
import type { useSupplierSegmentDocs } from './useSupplierSegmentDocs';

const GST_STATUS_OPTS = GST_STATUSES.map(s => ({ value: s, label: s }));

export type SupplierStep2KycProps = {
  tab: KycTab;
  kyc: ReturnType<typeof useSupplierKyc>;
  segmentDocs: ReturnType<typeof useSupplierSegmentDocs>;
  /** For the panels' wording ("…of SwiftCargo"). */
  supplierName: string;
  /** The supplier's GST Number from Step 1: the GST Scrutiny form starts with it. */
  gstNumber: string;
  gstApplies: boolean;
  domestic: boolean;
  /** Edit: the last bank account / GST record cannot be deleted. */
  isEdit: boolean;
};

export default function SupplierStep2Kyc({ tab, kyc, segmentDocs, supplierName, gstNumber, gstApplies, domestic, isEdit }: SupplierStep2KycProps) {
  const name = supplierName.trim() || 'this supplier';

  if (tab === 'gst') {
    const staleNote = kyc.gstMeta && kyc.gstMeta.is_fresh === false && kyc.gstMeta.freshness_note;
    return (
      <GstScrutinyPanel
        rows={kyc.gstPanelRows}
        customerName={name}
        partyNoun="supplier"
        defaultGstNumber={gstNumber.trim()}
        statusOptions={GST_STATUS_OPTS}
        canAdd={kyc.canAddGst}
        checkGstNumber={checkSupplierGstin}
        cleanInput={SUPPLIER_GST_CLEAN}
        lockLastTip={isEdit && gstApplies ? 'A GST-registered supplier needs at least one GST scrutiny record - add another one before removing this' : undefined}
        notice={staleNote ? <MasterFieldNote tone="error" icon={MAP_ROW_ICO.warn}>{staleNote}</MasterFieldNote> : undefined}
        onAdd={kyc.saveGstDraft}
        onDelete={row => kyc.removeGstRow(String(row.id))}
      />
    );
  }

  if (tab === 'bank') {
    return (
      <BankDetailsPanel
        rows={kyc.bankPanelRows}
        domestic={domestic}
        customerName={name}
        partyNoun="supplier"
        accountUse="for payments to"
        editable={false}
        compact
        addressOptional
        proofTypes={{ accept: IMG_PDF_ACCEPT, hint: IMG_PDF_HINT }}
        lockLastTip={isEdit ? 'A supplier needs at least one bank account - add another one before removing this' : undefined}
        rules={{ ...supplierBankRules(kyc.bankRows, !domestic), onSave: kyc.saveBank, onDelete: kyc.removeBankRow }}
      />
    );
  }

  /* Company DD / Owner KYC / Trade Licence. */
  const category = KYC_CAT[tab];
  const sub = KYC_SUB[tab] as DocSubTab;
  const required = segmentDocs.segmentDocs[category];
  const manualRows = tab === 'company' ? kyc.ddRows.length : tab === 'owner' ? kyc.ownerRows.length : kyc.licenseRows.length;
  const showSegmentDocs = segmentDocs.loading || (manualRows === 0 && required.length > 0);

  return (
    <KycDocCard sub={sub} count={manualRows || required.length}>
      {showSegmentDocs ? (
        <SegmentRefPanel
          loading={segmentDocs.loading}
          docs={segRefDocsOf(required)}
          tabKey={tab}
          category={category}
          nameCol={tab === 'owner' ? 'KYC Document Name' : 'Document Name'}
          placeholder={KYC_TAB_META[sub].placeholder}
          uploads={segmentDocs.uploads}
          setUploads={segmentDocs.setUploads}
          persistUpload={segmentDocs.persistUpload}
        />
      ) : tab === 'company' ? (
        <DdTable
          rows={kyc.ddRows}
          onRemove={id => kyc.removeDocRow('dd', id)}
          onAttach={(id, file) => kyc.attachFile('dd', id, file)}
          onClearFile={id => kyc.clearFile('dd', id)}
        />
      ) : tab === 'owner' ? (
        <OwnerKycTable rows={kyc.ownerRows} onRemove={id => kyc.removeDocRow('owner', id)} />
      ) : (
        <TradeLicenseTable
          rows={kyc.licenseRows}
          onRemove={id => kyc.removeDocRow('license', id)}
          onAttach={(id, file) => kyc.attachFile('license', id, file)}
          onClearFile={id => kyc.clearFile('license', id)}
        />
      )}
    </KycDocCard>
  );
}
