<?php

namespace Database\Seeders;

use App\Models\SalesMeeting;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * QA data for the Sales Meeting Planner UI checks: one meeting per case the planner has to show
 * (opportunity ID + date, single Overdue status, "Was" date, status history, a busy day, the 7-day strip).
 *
 *   SALES_SEED_USER_ID=13 php artisan db:seed --class=SalesMeetingPlannerQaSeeder
 *
 * Re-runnable: QA rows are marked by the @qa-planner.test e-mail domain and replaced on every run.
 * Remove them with:  SALES_SEED_USER_ID=13 SALES_QA_CLEAN=1 php artisan db:seed --class=SalesMeetingPlannerQaSeeder
 */
class SalesMeetingPlannerQaSeeder extends Seeder
{
    private const MARK = '@qa-planner.test';

    public function run(): void
    {
        $user = User::find((int) env('SALES_SEED_USER_ID'));
        if (!$user || !$user->client_id) {
            $this->command?->warn('SalesMeetingPlannerQaSeeder: set SALES_SEED_USER_ID to a tenant-scoped user.');
            return;
        }

        $removed = $this->scoped(SalesMeeting::withTrashed(), $user)->where('email', 'like', '%' . self::MARK)->forceDelete();
        if (env('SALES_QA_CLEAN')) {
            $this->command?->info("SalesMeetingPlannerQaSeeder: removed {$removed} QA meetings.");
            return;
        }

        $today = Carbon::today();
        $by    = $user->name ?: 'Sales Team';
        $opps  = DB::table('leads')->where('client_id', $user->client_id)
            ->whereNotNull('opp_code')->where('opp_code', '!=', '')
            ->orderByDesc('id')->limit(6)->get(['opp_code', 'sender_company', 'created_at'])->all();
        $next  = ['virtual' => $this->lastCodeNumber($user, 'VM-'), 'physical' => $this->lastCodeNumber($user, 'PM-')];

        foreach ($this->specs() as $i => $s) {
            $date = $today->copy()->addDays($s['off']);
            $opp  = isset($s['opp']) && $opps ? $opps[$s['opp'] % count($opps)] : null;
            $code = ($s['type'] === 'physical' ? 'PM-' : 'VM-') . str_pad((string) ++$next[$s['type']], 3, '0', STR_PAD_LEFT);
            $slug = strtolower(preg_replace('/[^a-z]+/i', '.', $s['person']));

            $row = new SalesMeeting([
                'client_id'          => $user->client_id,
                'branch_id'          => $user->branch_id,
                'created_by_user_id' => $user->id,
                'code'               => $code,
                'opp_id'             => $opp?->opp_code,
                'opp_date'           => $opp ? Carbon::parse($opp->created_at)->toDateString() : null,
                'customer'           => $opp?->sender_company ?: $s['person'],
                'person_name'        => $s['person'],
                'email'              => $slug . self::MARK,
                'contact'            => $s['phone'],
                'platform'           => $s['platform'],
                'date'               => $date->toDateString(),
                'start_time'         => $s['start'],
                'end_time'           => $s['end'],
                'link'               => $s['type'] === 'virtual' ? $s['place'] : null,
                'venue'              => $s['type'] === 'physical' ? $s['place'] : null,
                'agenda'             => $s['agenda'],
                'status'             => $s['status'],
                'type'               => $s['type'],
            ]);
            $row->created_at = min($date->copy()->subDays(3)->setTimeFromTimeString('10:00'), now()->subMinutes(60 - $i));

            if ($s['status'] === SalesMeeting::STATUS_DONE) {
                $row->outcome = $s['outcome'];
                $row->done_at = min($date->copy()->setTimeFromTimeString($s['end'])->addMinutes(10), now());
            } elseif ($s['status'] === SalesMeeting::STATUS_CANCELLED) {
                $row->cancel_reason        = $s['cancel'][0];
                $row->cancel_note          = $s['cancel'][1];
                $row->cancelled_at         = min($date->copy()->setTimeFromTimeString($s['start'])->subDay(), now());
                $row->cancelled_by         = $by;
                $row->cancelled_by_user_id = $user->id;
            } elseif ($s['status'] === SalesMeeting::STATUS_POSTPONED) {
                $row->history = array_map(fn (array $p) => [
                    'from_date'  => $today->copy()->addDays($p['from'])->toDateString(),
                    'from_start' => $p['fs'], 'from_end' => $p['fe'],
                    'to_date'    => $today->copy()->addDays($p['to'] ?? $s['off'])->toDateString(),
                    'to_start'   => $p['ts'] ?? $s['start'], 'to_end' => $p['te'] ?? $s['end'],
                    'reason'     => $p['reason'], 'note' => $p['note'],
                    'at'         => min($today->copy()->addDays($p['from'])->subDay()->setTimeFromTimeString('11:00'), now())->toIso8601String(),
                    'by'         => $by,
                ], $s['hist']);
                $row->postponed_count = count($s['hist']);
            }
            $row->save();
            $this->command?->line(sprintf('  %-7s %-10s %-11s %s', $code, $date->toDateString(), $s['status'], $s['case']));
        }

        $this->command?->info('SalesMeetingPlannerQaSeeder: seeded ' . count($this->specs()) . " QA meetings for user {$user->id} (client {$user->client_id}, branch " . ($user->branch_id ?? 'null') . ').'
            . ($opps ? '' : ' No leads with an opportunity ID in this client, so no OPP IDs were set.'));
    }

    private function scoped($query, User $user)
    {
        return $query->where('client_id', $user->client_id)
            ->when($user->branch_id === null, fn ($q) => $q->whereNull('branch_id'), fn ($q) => $q->where('branch_id', $user->branch_id));
    }

    private function lastCodeNumber(User $user, string $prefix): int
    {
        $max = 0;
        foreach ($this->scoped(SalesMeeting::withTrashed(), $user)->where('code', 'like', $prefix . '%')->pluck('code') as $code) {
            if (preg_match('/^' . preg_quote($prefix, '/') . '(\d+)$/', $code, $m)) $max = max($max, (int) $m[1]);
        }
        return $max;
    }

    /** off = days from today; case = what the row is there to check. */
    private function specs(): array
    {
        $long = 'QA long agenda: confirm the revised price list, packing (25 kg PP bags, private label), the inspection agency, '
            . 'LC draft clauses, the shipment window, the documents set (COA, COO, phyto, packing list, invoice) and who signs each one.';
        $v = fn (array $s) => ['type' => 'virtual'] + $s;
        $p = fn (array $s) => ['type' => 'physical'] + $s;

        return [
            // List: OPP ID with the opportunity date under it
            $v(['case' => 'OPP ID + opportunity date', 'off' => 2, 'start' => '10:00', 'end' => '10:45', 'status' => 'In Progress', 'opp' => 0,
                'platform' => 'Google Meet', 'place' => 'https://meet.google.com/qa-opp-date', 'person' => 'QA Opp Date', 'phone' => '+91 98200 10001',
                'agenda' => 'QA: opportunity ID and date shown under the OPP pill']),
            // Single status: pending, end time passed -> only "Overdue"
            $v(['case' => 'Pending overdue (one Overdue pill)', 'off' => -1, 'start' => '11:00', 'end' => '11:30', 'status' => 'In Progress', 'opp' => 1,
                'platform' => 'Zoom', 'place' => 'https://zoom.us/j/9000000002', 'person' => 'QA Overdue Pending', 'phone' => '+91 98200 10002',
                'agenda' => 'QA: pending meeting whose end time has passed']),
            // Single status + Was tag: postponed to a day that has also passed
            $v(['case' => 'Postponed overdue + Was tag', 'off' => -2, 'start' => '15:00', 'end' => '15:30', 'status' => 'Postponed',
                'platform' => 'Microsoft Teams', 'place' => 'https://teams.microsoft.com/l/meetup-join/qa-post-od', 'person' => 'QA Overdue Postponed', 'phone' => '+91 98200 10003',
                'agenda' => 'QA: postponed meeting that is now overdue',
                'hist' => [['from' => -5, 'fs' => '15:00', 'fe' => '15:30', 'reason' => 'Customer requested reschedule', 'note' => 'Moved by two days.']]]),
            // Was tag + status history with two entries (alignment)
            $v(['case' => 'Postponed twice (Was + 2 history rows)', 'off' => 5, 'start' => '12:00', 'end' => '12:45', 'status' => 'Postponed', 'opp' => 2,
                'platform' => 'Webex', 'place' => 'https://acme.webex.com/meet/qa-twice', 'person' => 'QA Postponed Twice', 'phone' => '+91 98200 10004',
                'agenda' => $long,
                'hist' => [
                    ['from' => 1, 'fs' => '09:00', 'fe' => '09:45', 'to' => 3, 'ts' => '09:00', 'te' => '09:45', 'reason' => 'Awaiting documents or information', 'note' => 'Waiting for the revised COA from the lab before we can discuss the specification.'],
                    ['from' => 3, 'fs' => '09:00', 'fe' => '09:45', 'reason' => 'Our team member unavailable', 'note' => null],
                ]]),
            // Completed: outcome in the status history, actions locked
            $v(['case' => 'Completed with outcome', 'off' => -3, 'start' => '16:00', 'end' => '16:30', 'status' => 'Done', 'opp' => 3,
                'platform' => 'WhatsApp Video', 'place' => 'https://wa.me/919820010005', 'person' => 'QA Completed', 'phone' => '+91 98200 10005',
                'agenda' => 'QA: completed meeting', 'outcome' => 'Price agreed, PI to be shared by Friday.']),
            // Cancelled: reason + note in the history, red pill
            $v(['case' => 'Cancelled with reason', 'off' => 3, 'start' => '14:00', 'end' => '14:30', 'status' => 'Cancelled',
                'platform' => 'Skype', 'place' => 'https://join.skype.com/qaCancelled', 'person' => 'QA Cancelled', 'phone' => '+91 98200 10006',
                'agenda' => 'QA: cancelled meeting', 'cancel' => ['Requirement already fulfilled', 'Buyer closed the order with an existing supplier.']]),
            // Today, later in the day: Pending (not overdue), Today highlight
            $v(['case' => 'Today, not overdue', 'off' => 0, 'start' => '20:00', 'end' => '20:30', 'status' => 'In Progress',
                'platform' => 'Google Meet', 'place' => 'https://meet.google.com/qa-today', 'person' => 'QA Today Later', 'phone' => '+91 98200 10007',
                'agenda' => 'QA: today, end time still ahead']),
            // Busy day: "+N more" in the tile, scrolling agenda in the right panel
            $v(['case' => 'Busy day 1/5 (+N more, panel scroll)', 'off' => 4, 'start' => '09:00', 'end' => '09:30', 'status' => 'In Progress', 'opp' => 4,
                'platform' => 'Zoom', 'place' => 'https://zoom.us/j/9000000011', 'person' => 'QA Busy One', 'phone' => '+91 98200 10011', 'agenda' => 'QA busy day 1']),
            $v(['case' => 'Busy day 2/5', 'off' => 4, 'start' => '10:00', 'end' => '10:30', 'status' => 'In Progress',
                'platform' => 'Microsoft Teams', 'place' => 'https://teams.microsoft.com/l/meetup-join/qa-busy-2', 'person' => 'QA Busy Two', 'phone' => '+91 98200 10012', 'agenda' => 'QA busy day 2']),
            $v(['case' => 'Busy day 3/5', 'off' => 4, 'start' => '11:00', 'end' => '11:30', 'status' => 'Postponed',
                'platform' => 'Google Meet', 'place' => 'https://meet.google.com/qa-busy-3', 'person' => 'QA Busy Three', 'phone' => '+91 98200 10013', 'agenda' => 'QA busy day 3',
                'hist' => [['from' => 2, 'fs' => '11:00', 'fe' => '11:30', 'reason' => 'Customer requested reschedule', 'note' => null]]]),
            $v(['case' => 'Busy day 4/5', 'off' => 4, 'start' => '12:00', 'end' => '12:30', 'status' => 'Cancelled',
                'platform' => 'Webex', 'place' => 'https://acme.webex.com/meet/qa-busy-4', 'person' => 'QA Busy Four', 'phone' => '+91 98200 10014', 'agenda' => 'QA busy day 4',
                'cancel' => ['Other', 'Duplicate booking.']]),
            $v(['case' => 'Busy day 5/5', 'off' => 4, 'start' => '13:00', 'end' => '13:30', 'status' => 'In Progress',
                'platform' => 'Skype', 'place' => 'https://join.skype.com/qaBusy5', 'person' => 'QA Busy Five', 'phone' => '+91 98200 10015', 'agenda' => 'QA busy day 5']),
            // Physical tab: the same cases
            $p(['case' => 'Physical: OPP ID + date', 'off' => 1, 'start' => '11:00', 'end' => '12:00', 'status' => 'In Progress', 'opp' => 5,
                'platform' => 'Client Office Visit', 'place' => 'Corporate office, Andheri East, Mumbai', 'person' => 'QA Physical Opp', 'phone' => '+91 98200 10021',
                'agenda' => 'QA: physical meeting with an opportunity']),
            $p(['case' => 'Physical: pending overdue', 'off' => -1, 'start' => '15:00', 'end' => '16:00', 'status' => 'In Progress',
                'platform' => 'Site / Factory Visit', 'place' => 'Plant 2, MIDC Chakan, Pune', 'person' => 'QA Physical Overdue', 'phone' => '+91 98200 10022',
                'agenda' => 'QA: physical meeting whose end time has passed']),
            $p(['case' => 'Physical: postponed + Was', 'off' => 6, 'start' => '10:00', 'end' => '11:00', 'status' => 'Postponed',
                'platform' => 'Product Demo', 'place' => 'Hospital procurement wing, Bengaluru', 'person' => 'QA Physical Postponed', 'phone' => '+91 98200 10023',
                'agenda' => 'QA: physical postponed meeting',
                'hist' => [['from' => 2, 'fs' => '10:00', 'fe' => '11:00', 'reason' => 'Our team member unavailable', 'note' => 'Sales head travelling.']]]),
        ];
    }
}
