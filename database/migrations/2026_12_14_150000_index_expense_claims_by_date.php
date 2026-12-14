<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The Expense Management date filters (This Week / Month / Year) range over
 * expense_date, and the list also counts every match for its pager and
 * summary. There was no index covering that, so the wider the range the more
 * of the table had to be read — which is the shape QA measured: This Week
 * 552 ms against This Year 1.3 s.
 *
 * client_id leads because every query on this table is tenant-scoped first;
 * expense_date follows so a range narrows within the tenant. (QA #242-#244)
 *
 * Paired with dropping whereDate() in ExpenseClaimController: that generated
 * "expense_date"::date >= ?, and a cast column cannot use this index.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('expense_claims', function (Blueprint $table) {
            $table->index(['client_id', 'expense_date'], 'expense_claims_client_id_expense_date_index');
        });
    }

    public function down(): void
    {
        Schema::table('expense_claims', function (Blueprint $table) {
            $table->dropIndex('expense_claims_client_id_expense_date_index');
        });
    }
};
