import type {PilotInbox} from './pilot-reminders'

/** Export only the freshly read totals for the selected filter. No row or identity is included. */
export function operationsReport(inbox:PilotInbox,mine:boolean){
  const {total,checked,overdue,soon,open,unowned,renewing,covered,exposed}=inbox.summary
  return {
    format:'weekly-pilot-operations.v1',scope:mine?'mine':'account',observedAt:inbox.checkedAt,
    counts:{total,checked,overdue,soon,open,unowned,renewing,covered,exposed},
    priority:unowned?'claim':renewing?'renewal':overdue?'overdue':open?'findings':soon?'soon':
      total>checked?'review':total?'monitor':'empty',
    humanSignoff:'pending',languages:{en:'pending','zh-HK':'pending'},pilot:'hold',
    vendorConnected:false,liveRelease:'blocked',externalSpend:0,
  } as const
}
