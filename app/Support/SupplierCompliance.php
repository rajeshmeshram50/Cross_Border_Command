<?php

namespace App\Support;

use App\Models\ClmAgreementLibrary;
use App\Models\ClmSegment;
use App\Models\ClmSegmentRule;
use App\Models\ClmSignatureRequest;
use App\Models\SegmentDocUpload;
use App\Models\Masters\Segments;
use App\Models\Vendor;
use App\Models\VendorAddress;
use App\Services\P2p\Supplier\JsonBatch;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

class SupplierCompliance
{
    public const COMPLIANT     = 'Compliant';
    public const NON_COMPLIANT = 'Non Compliant';

    private const DOC_CATEGORIES = ['kyc', 'dd', 'tl', 'td'];

    private const CASE_CATEGORIES = ['td'];

    /** Same lock key as the vendor_compliance triggers (see the create_vendor_compliance_table migration). */
    private const STORE_LOCK = 7310425561;

    /**
     * statuses(), read from vendor_compliance where a stored row is still valid; the others are
     * computed (statuses()) and stored. Same answers as statuses(): a stored row is dropped by
     * the triggers whenever its inputs change, and is not used once today is past valid_until.
     */
    public static function cachedStatuses(array $vendorIds, int $clientId): array
    {
        $vendorIds = array_values(array_unique(array_map('intval', $vendorIds)));
        if (empty($vendorIds) || !$clientId) return [];

        $today = Carbon::today()->toDateString();
        // All the client's stored rows (no 20,000-id list to send); only the wanted ones are kept.
        $stored = DB::table('vendor_compliance')->where('client_id', $clientId)
            ->where(fn ($w) => $w->whereNull('valid_until')->orWhere('valid_until', '>=', $today))
            ->pluck('status', 'vendor_id')->all();

        $out = [];
        $missing = [];
        foreach ($vendorIds as $vid) {
            if (isset($stored[$vid])) $out[$vid] = $stored[$vid];
            else $missing[] = $vid;
        }
        if (!$missing) return $out;

        // Compute + store under the triggers' lock: a change committed meanwhile waits, then
        // drops these rows; one committed before is already in what is read here.
        $fresh = DB::transaction(function () use ($missing, $clientId) {
            DB::statement('select pg_advisory_xact_lock(?)', [self::STORE_LOCK]);
            $validUntil = [];
            $fresh = self::statuses($missing, $clientId, $validUntil);
            foreach (array_chunk(array_keys($fresh), 5000) as $ids) {
                DB::statement(
                    'insert into vendor_compliance (client_id, vendor_id, status, valid_until, computed_at)'
                    . ' select ?, v, s, d, now() from unnest(?::bigint[], ?::text[], ?::date[]) as x(v, s, d)'
                    . ' on conflict (client_id, vendor_id) do update set status = excluded.status,'
                    . ' valid_until = excluded.valid_until, computed_at = excluded.computed_at',
                    [
                        $clientId,
                        '{' . implode(',', $ids) . '}',
                        '{' . implode(',', array_map(fn ($id) => '"' . $fresh[$id] . '"', $ids)) . '}',
                        '{' . implode(',', array_map(fn ($id) => $validUntil[$id] ?? 'NULL', $ids)) . '}',
                    ]
                );
            }
            return $fresh;
        });

        return $out + $fresh;
    }

    /**
     * @param array $validUntil filled per supplier: the earliest upload / signed-agreement expiry
     *                          date not passed yet (Y-m-d), or null when none can expire.
     */
    public static function statuses(array $vendorIds, int $clientId, array &$validUntil = []): array
    {
        $vendorIds = array_values(array_unique(array_map('intval', $vendorIds)));
        if (empty($vendorIds) || !$clientId) return [];

        $today = Carbon::today();

        // Everything below in one round trip (each part the same query it was on its own,
        // with only the columns used here). Segments: those of these suppliers - the ids
        // are narrowed to the suppliers' own segments below, as the old whereIn did.
        // The ids as ONE array parameter: 20,000 ids written out in each of the 8 parts made a
        // ~1 MB statement that took ~1 s to parse and plan. Same rows as whereIntegerInRaw().
        $idArray = '{' . implode(',', $vendorIds) . '}';
        $inIds = fn ($q, string $col) => $q->whereRaw("$col = any(?::bigint[])", [$idArray]);

        $vendorQuery = Vendor::query()->tap(fn ($w) => $inIds($w, 'id'))->select(['id', 'segment_id']);
        $segmentIdsOfVendors = DB::table('vendor_segments')->tap(fn ($w) => $inIds($w, 'vendor_id'))->select('segment_id')
            ->union(DB::table('vendors')->tap(fn ($w) => $inIds($w, 'id'))->whereNotNull('segment_id')->select('segment_id'));
        $data = JsonBatch::get([
            'vendors'    => $vendorQuery,
            // The suppliers' segments (vendor->segments: the pivot, Segments' own scopes) and
            // main contact country (vendor->primaryAddress->country), as rows for all suppliers
            // at once: per-supplier sub-selects cost ~2.2 s of SQL at 20,000 suppliers.
            'vendor_segments' => Segments::query()
                ->join('vendor_segments', 'vendor_segments.segment_id', '=', 'clm_segments.id')
                ->tap(fn ($w) => $inIds($w, 'vendor_segments.vendor_id'))
                ->select(['vendor_segments.vendor_id', 'clm_segments.id']),
            'primary_countries' => VendorAddress::query()
                ->leftJoin('master_countries', 'master_countries.id', '=', 'vendor_addresses.country_id')
                ->where('vendor_addresses.is_primary', true)
                ->tap(fn ($w) => $inIds($w, 'vendor_addresses.vendor_id'))
                ->orderBy('vendor_addresses.id')
                ->select(['vendor_addresses.vendor_id', 'master_countries.name']),
            'rules'      => ClmSegmentRule::where('client_id', $clientId)->select(['segment_id', 'document_type', 'doc_selections']),
            'uploads'    => SegmentDocUpload::query()
                ->where('uploadable_type', Vendor::class)
                ->tap(fn ($w) => $inIds($w, 'uploadable_id'))
                ->select(['uploadable_id', 'category', 'doc_code', 'expiry_date']),
            'segments'   => ClmSegment::where('client_id', $clientId)->whereIn('id', $segmentIdsOfVendors)
                ->select(['id', 'name', 'code', 'regulatory_status']),
            'library'    => ClmAgreementLibrary::where('client_id', $clientId)
                ->where('agr_status', 'Active')
                ->orderBy('id')
                ->select(['id', 'regulatory', 'segment', 'segment_ids', 'party']),
            'signatures' => ClmSignatureRequest::query()
                ->where('client_id', $clientId)
                ->where('model_name', 'Vendor')
                ->where('document_type', ClmSignatureRequest::DOC_AGREEMENT)
                ->where('status', 'completed')
                ->tap(fn ($w) => $inIds($w, 'party_id'))
                ->orderBy('id')
                ->select(['id', 'party_id', 'trade_doc_id', 'trade_doc_ids', 'expiry_date']),
            'po_vendors' => DB::table('p2p_purchase_orders')
                ->where('client_id', $clientId)
                ->tap(fn ($w) => $inIds($w, 'vendor_id'))
                ->whereNull('deleted_at')
                ->distinct()
                ->select('vendor_id'),
        ]);

        // No Vendor models: building one (plus segment, address and country models) per
        // supplier took ~8 s at 20,000 suppliers. Same values as the relations gave:
        // segments->pluck('id') unique (else segment_id), primaryAddress->country->name.
        $segsOf = [];
        foreach ($data['vendor_segments'] as $row) {
            $vid = (int) $row['vendor_id'];
            $sid = (int) $row['id'];
            if (!in_array($sid, $segsOf[$vid] ?? [], true)) $segsOf[$vid][] = $sid;
        }
        $countryOf = [];
        foreach ($data['primary_countries'] as $row) {
            $countryOf[(int) $row['vendor_id']] ??= $row['name'];   // hasOne: the first row
        }
        $segIdsByVendor = [];
        $docTypeByVendor = [];
        foreach ($data['vendors'] as $v) {
            $vid = (int) $v['id'];
            $ids = $segsOf[$vid] ?? [];
            if (empty($ids) && $v['segment_id']) $ids = [(int) $v['segment_id']];
            $segIdsByVendor[$vid] = $ids;
            $docTypeByVendor[$vid] = trim((string) ($countryOf[$vid] ?? null)) === 'India' ? 'domestic' : 'international';
        }

        $rulesBySegment = [];
        foreach ($data['rules'] as $rule) {
            $rulesBySegment[(int) $rule['segment_id']][] = (object) $rule;
        }

        $uploadsByVendor = [];
        foreach ($data['uploads'] as $u) {
            $uploadsByVendor[(int) $u['uploadable_id']][$u['category'] . '::' . $u['doc_code']] = $u['expiry_date'];
        }

        $allSegIds = collect($segIdsByVendor)->flatten()->unique()->values()->all();
        $agreementsBySegment = self::agreementLibrary($allSegIds, $data['segments'], $data['library']);
        $signedByVendor      = self::signedAgreements($data['signatures']);

        $hasPo = array_fill_keys(array_map(fn ($r) => (int) $r['vendor_id'], $data['po_vendors']), true);

        // Per-request memos (same answers, computed once): the mandatory-document set per
        // (segments, document type, has PO) and "is this date before today" per date string.
        $mandatoryMemo = [];
        $expiredMemo = [];
        $dayMemo = [];
        $todayStr = $today->toDateString();
        $out = [];
        foreach ($vendorIds as $vid) {
            // The status can only change by date when an expiry still ahead passes.
            $next = null;
            foreach (array_merge(array_values($uploadsByVendor[$vid] ?? []), array_values($signedByVendor[$vid] ?? [])) as $d) {
                if (!$d) continue;
                $day = $dayMemo[$d] ??= Carbon::parse($d)->toDateString();
                if ($day >= $todayStr && ($next === null || $day < $next)) $next = $day;
            }
            $validUntil[$vid] = $next;
            $out[$vid] = self::evaluate(
                $segIdsByVendor[$vid] ?? [],
                $docTypeByVendor[$vid] ?? 'international',
                $rulesBySegment,
                $uploadsByVendor[$vid] ?? [],
                $agreementsBySegment,
                $signedByVendor[$vid] ?? [],
                $today,
                isset($hasPo[$vid]),
                $mandatoryMemo,
                $expiredMemo
            );
        }
        return $out;
    }

    public static function status(int $vendorId, int $clientId): string
    {
        return self::statuses([$vendorId], $clientId)[$vendorId] ?? self::COMPLIANT;
    }

    private static function evaluate(
        array $segIds,
        string $docType,
        array $rulesBySegment,
        array $uploads,
        array $agreementsBySegment,
        array $signed,
        Carbon $today,
        bool $hasCase,
        array &$mandatoryMemo = [],
        array &$expiredMemo = []
    ): string {
        $expired = function ($d) use ($today, &$expiredMemo): bool {
            if (!$d) return false;
            return $expiredMemo[$d] ??= Carbon::parse($d)->lt($today);
        };
        $memoKey = $docType . '|' . ($hasCase ? 1 : 0) . '|' . implode(',', $segIds);
        $mandatory = $mandatoryMemo[$memoKey] ?? null;
        if ($mandatory === null) {
        $mandatory = [];
        foreach ($segIds as $sid) {
            $rules = $rulesBySegment[$sid] ?? [];
            if (empty($rules)) continue;
            $rule = null;
            foreach ($rules as $r) { if ($r->document_type === $docType) { $rule = $r; break; } }
            $rule = $rule ?? $rules[0];

            $sel = $rule->doc_selections ?? [];
            foreach (self::DOC_CATEGORIES as $cat) {
                if (!$hasCase && in_array($cat, self::CASE_CATEGORIES, true)) continue;
                $entries = $sel[$cat] ?? [];
                if (!is_array($entries)) continue;
                foreach ($entries as $code => $req) {
                    if ($req === 'M') $mandatory[$cat . '::' . $code] = true;
                }
            }
        }
        $mandatoryMemo[$memoKey] = $mandatory;
        }

        foreach (array_keys($mandatory) as $key) {
            if (!array_key_exists($key, $uploads)) return self::NON_COMPLIANT;
            if ($expired($uploads[$key])) return self::NON_COMPLIANT;
        }

        foreach ($uploads as $expiry) {
            if ($expired($expiry)) return self::NON_COMPLIANT;
        }

        if (!$hasCase) return self::COMPLIANT;
        foreach ($segIds as $sid) {
            foreach ($agreementsBySegment[$sid] ?? [] as $agrId) {
                if (!array_key_exists($agrId, $signed)) return self::NON_COMPLIANT;
                if ($expired($signed[$agrId])) return self::NON_COMPLIANT;
            }
        }

        return self::COMPLIANT;
    }

    /** Rows are the JSON rows statuses() read (json columns already decoded, as the model casts did). */
    private static function agreementLibrary(array $segIds, array $segmentRows, array $libraryRows): array
    {
        if (empty($segIds)) return [];

        // The suppliers' segments of the client (the rows came for a superset of the ids).
        $segments = array_filter($segmentRows, fn ($s) => in_array((int) $s['id'], $segIds));
        if (empty($segments)) return [];
        if (empty($libraryRows)) return [];

        $bySegment = [];
        foreach ($segments as $seg) {
            $seg = (object) $seg;
            $ids = [];
            foreach ($libraryRows as $row) {
                // By segment id when the row has ids, else name/code as before.
                if (!LibrarySegments::matches($row, $seg)) continue;
                if (!self::supplierApplicable($row['party'])) continue;
                $ids[] = (int) $row['id'];
            }
            $bySegment[(int) $seg->id] = $ids;
        }
        return $bySegment;
    }

    private static function supplierApplicable(?string $party): bool
    {
        $tokens = array_filter(array_map(fn ($t) => strtolower(trim($t)), explode(',', (string) $party)));
        if (empty($tokens)) return true;
        foreach ($tokens as $t) {
            if ($t === 'supplier' || str_starts_with($t, 'supplier')) return true;
        }
        return false;
    }

    private static function signedAgreements(array $rows): array
    {
        $out = [];
        foreach ($rows as $r) {
            $ids = is_array($r['trade_doc_ids']) && $r['trade_doc_ids'] ? $r['trade_doc_ids'] : [$r['trade_doc_id']];
            foreach ((array) $ids as $id) {
                $id = (int) $id;
                if ($id) $out[(int) $r['party_id']][$id] = $r['expiry_date'];
            }
        }
        return $out;
    }
}
