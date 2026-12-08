<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * International suppliers (primary address outside India) were saved with
 * gst_applicable = null — by Add / Edit and by Bulk Import. GST does not apply
 * to them, so it is "No"; new saves write "No" from now on, and this sets the
 * existing rows to match. Data only — no schema change.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('vendors')
            ->whereNull('gst_applicable')
            ->whereExists(fn ($q) => $this->international($q))
            ->update(['gst_applicable' => 'No']);
    }

    /**
     * Left as is on rollback. Some international suppliers already held "No" before
     * this ran (Sourcing saves "No"), and they cannot be told apart from the rows set
     * here, so turning "No" back into null would also change those. "No" is correct
     * for an international supplier, and the code before this change only ever tests
     * for "Yes", so it reads these rows the same.
     */
    public function down(): void
    {
    }

    private function international($q): void
    {
        $q->select(DB::raw(1))
            ->from('vendor_addresses as a')
            ->join('master_countries as c', 'c.id', '=', 'a.country_id')
            ->whereColumn('a.vendor_id', 'vendors.id')
            ->where('a.is_primary', true)
            ->whereRaw('LOWER(c.name) <> ?', ['india']);
    }
};
