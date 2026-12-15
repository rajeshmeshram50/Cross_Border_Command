<?php

namespace App\Support;

use App\Models\ClmAgreementLibrary;
use App\Models\ClmSegment;
use App\Models\ClmSegmentRule;
use App\Models\ClmSignatureRequest;
use App\Models\SegmentDocUpload;
use App\Models\Vendor;
use App\Services\P2p\Supplier\EmbeddedRelations;
use App\Services\P2p\Supplier\JsonBatch;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

class SupplierCompliance
{
    public const COMPLIANT     = 'Compliant';
    public const NON_COMPLIANT = 'Non Compliant';

    private const DOC_CATEGORIES = ['kyc', 'dd', 'tl', 'td'];

    private const CASE_CATEGORIES = ['td'];

    /** What statuses() reads of each supplier (EmbeddedRelations spec). */
    private const VENDOR_EMBED = [
        'segments'       => ['cols' => ['id']],
        'primaryAddress' => ['cols' => ['id', 'vendor_id', 'country_id'], 'with' => ['country' => ['cols' => ['id', 'name']]]],
    ];

    public static function statuses(array $vendorIds, int $clientId): array
    {
        $vendorIds = array_values(array_unique(array_map('intval', $vendorIds)));
        if (empty($vendorIds) || !$clientId) return [];

        $today = Carbon::today();

        // Everything below in one round trip (each part the same query it was on its own,
        // with only the columns used here). Segments: those of these suppliers - the ids
        // are narrowed to the suppliers' own segments below, as the old whereIn did.
        $vendorQuery = Vendor::query()->whereIntegerInRaw('id', $vendorIds)->select(['id', 'segment_id']);
        $segmentIdsOfVendors = DB::table('vendor_segments')->whereIntegerInRaw('vendor_id', $vendorIds)->select('segment_id')
            ->union(DB::table('vendors')->whereIntegerInRaw('id', $vendorIds)->whereNotNull('segment_id')->select('segment_id'));
        $data = JsonBatch::get([
            'vendors'    => EmbeddedRelations::select($vendorQuery, self::VENDOR_EMBED),
            'rules'      => ClmSegmentRule::where('client_id', $clientId)->select(['segment_id', 'document_type', 'doc_selections']),
            'uploads'    => SegmentDocUpload::query()
                ->where('uploadable_type', Vendor::class)
                ->whereIntegerInRaw('uploadable_id', $vendorIds)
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
                ->whereIntegerInRaw('party_id', $vendorIds)
                ->orderBy('id')
                ->select(['id', 'party_id', 'trade_doc_id', 'trade_doc_ids', 'expiry_date']),
            'po_vendors' => DB::table('p2p_purchase_orders')
                ->where('client_id', $clientId)
                ->whereIntegerInRaw('vendor_id', $vendorIds)
                ->whereNull('deleted_at')
                ->distinct()
                ->select('vendor_id'),
        ]);

        $vendors = Vendor::hydrate($data['vendors']);
        EmbeddedRelations::hydrate($vendors, self::VENDOR_EMBED);

        $segIdsByVendor = [];
        $docTypeByVendor = [];
        foreach ($vendors as $v) {
            $ids = $v->segments->pluck('id')->map(fn ($x) => (int) $x)->unique()->values()->all();
            if (empty($ids) && $v->segment_id) $ids = [(int) $v->segment_id];
            $segIdsByVendor[$v->id] = $ids;

            $country = optional(optional($v->primaryAddress)->country)->name;
            $docTypeByVendor[$v->id] = trim((string) $country) === 'India' ? 'domestic' : 'international';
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

        $out = [];
        foreach ($vendorIds as $vid) {
            $out[$vid] = self::evaluate(
                $segIdsByVendor[$vid] ?? [],
                $docTypeByVendor[$vid] ?? 'international',
                $rulesBySegment,
                $uploadsByVendor[$vid] ?? [],
                $agreementsBySegment,
                $signedByVendor[$vid] ?? [],
                $today,
                isset($hasPo[$vid])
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
        bool $hasCase
    ): string {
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

        foreach (array_keys($mandatory) as $key) {
            if (!array_key_exists($key, $uploads)) return self::NON_COMPLIANT;
            $expiry = $uploads[$key];
            if ($expiry && Carbon::parse($expiry)->lt($today)) return self::NON_COMPLIANT;
        }

        foreach ($uploads as $expiry) {
            if ($expiry && Carbon::parse($expiry)->lt($today)) return self::NON_COMPLIANT;
        }

        if (!$hasCase) return self::COMPLIANT;
        foreach ($segIds as $sid) {
            foreach ($agreementsBySegment[$sid] ?? [] as $agrId) {
                if (!array_key_exists($agrId, $signed)) return self::NON_COMPLIANT;
                $exp = $signed[$agrId];
                if ($exp && Carbon::parse($exp)->lt($today)) return self::NON_COMPLIANT;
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
