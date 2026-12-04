<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\P2p\ServiceSupplier;
use App\Models\Product;
use App\Models\Vendor;
use App\Models\VendorProductMapping;
use App\Services\P2p\ServiceSupplierMapping;
use App\Services\P2p\Supplier\SupplierBulkSheet;
use App\Services\P2p\Supplier\SupplierListQuery;
use App\Services\P2p\Supplier\SupplierProductMapping;
use App\Support\MasterBundleCache;
use App\Support\MasterVisibility;
use App\Support\SupplierCompliance;
use App\Support\SupplierPricing;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * P2P › Supplier Management — list filters, bulk import / export and the
 * "Mapped Products & Services" tab (map / edit / delete one row).
 * Supplier create / edit steps, contacts, banks and GST scrutiny stay in
 * VendorController. The Evidence Vault is not touched here.
 */
class SupplierManagementController extends Controller
{
    private function baseQuery(Request $request)
    {
        $q = Vendor::query()->forUser($request->user(), $request->integer('branch_id') ?: null);
        SupplierListQuery::search($q, $request->query('q'));
        SupplierListQuery::scope($q, $request->query('scope'));
        SupplierListQuery::kind($q, $request->query('kind'));
        if ($status = $request->query('status')) $q->where('vendors.status', $status);
        return $q;
    }

    private function vendor(Request $request, int $id, bool $edit = false): Vendor
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($edit && ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit'))) {
            abort(response()->json(['message' => $denial], 403));
        }
        return $vendor;
    }

    private function download(string $body, string $name, string $format)
    {
        return response($body, 200, [
            'Content-Type'                  => $format === 'csv' ? 'text/csv; charset=UTF-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition'           => 'attachment; filename="' . $name . '"',
            'Content-Length'                => strlen($body),
            'Cache-Control'                 => 'no-store',
            'Access-Control-Expose-Headers' => 'Content-Disposition',
        ]);
    }

    /* ───────────── Filter drawer ───────────── */

    /** GET /vendors/filter-options — option lists + counts for the Filter Suppliers drawer. */
    public function filterOptions(Request $request): JsonResponse
    {
        return response()->json(['data' => SupplierListQuery::facets($this->baseQuery($request), $request, $request->user())]);
    }

}
