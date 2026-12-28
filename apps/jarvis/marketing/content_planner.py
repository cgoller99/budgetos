"""Local Buxme topic selection and private draft briefs. No network or paid calls."""
from datetime import datetime, timedelta
from statistics import median
import hashlib, json, re

# Original campaign seeds, based only on existing Buxme features.
# Four narration cues keep the verified local renderer's timing contract.
TOPICS = [
 ("bill-check","bills","Before the next bill arrives",[
 "Ever forget a bill until the money leaves your account?",
 "Take a minute to check what's due before your next payday.",
 "Buxme puts bills and your budget in one place.",
 "Give yourself a clearer picture. Find Buxme on the App Store."]),
 ("payday-plan","payday","Payday plan",[
 "Payday is a good time to decide where your money goes.",
 "Set aside your upcoming bills before planning the rest of your spending.",
 "Use Buxme to organize your income and expenses in one place.",
 "Make your next payday easier to plan. Find Buxme on the App Store."]),
 ("weekly-review","spending","Weekly spending review",[
 "Do you know where your money went over the last seven days?",
 "Look back at your spending and see which categories stand out.",
 "Buxme helps you organize transactions and review your budget.",
 "Make time for a money check-in. Find Buxme on the App Store."]),
 ("goal-check","goals","Savings goal check-in",[
 "Saving for something important starts with a clear picture of your money.",
 "Write down what you're saving for and check your progress regularly.",
 "Keep your goals and budget organized together with Buxme.",
 "See your progress one payday at a time. Find Buxme on the App Store."]),
 ("month-close","spending","Month-end check-in",[
 "Before the month ends, take a moment to review your spending.",
 "Check which expenses were planned and which ones surprised you.",
 "Use Buxme to organize your transactions and budget for next month.",
 "Start fresh with a clearer picture. Find Buxme on the App Store."]),
 ("calendar-preview","bills","Upcoming expense calendar",[
 "A bill you forget about can throw off your whole week.",
 "Look at what's coming up before making another spending decision.",
 "Buxme helps organize your bills, income, and spending in one place.",
 "Take a minute to look ahead. Find Buxme on the App Store."]),
 ("goal-steps","goals","Small savings steps",[
 "Big savings goals are easier to think about in smaller steps.",
 "Choose an amount that fits your own budget and check your progress.",
 "Keep your goals and everyday spending together in Buxme.",
 "Make your next step a planned one. Find Buxme on the App Store."]),
 ("income-check","payday","Income and expenses check",[
 "A paycheck isn't the same as money available to spend.",
 "Review the bills and expenses you need to cover first.",
 "Buxme helps you keep income, bills and your budget organized.",
 "Get a clearer view of what's ahead. Find Buxme on the App Store."]),
 ("subscription-review","bills","Recurring payment check",[
 "Small recurring payments can be easy to forget about.",
 "Review your bills and decide which expenses still fit your own plans.",
 "Track your spending and organize upcoming bills in Buxme.",
 "Give your budget a regular check-in. Find Buxme on the App Store."]),
 ("category-review","spending","Budget categories",[
 "A budget is easier to review when your spending is organized.",
 "Look at your categories and see where your money actually went.",
 "Buxme helps you track expenses and review your own budget.",
 "Trade guesswork for a clearer picture. Find Buxme on the App Store."]),
 ("new-month-plan","payday","New month money plan",[
 "A new month is a chance to look ahead at your money.",
 "Review upcoming bills and income before setting your spending plans.",
 "Buxme brings your budget and money planning into one place.",
 "Start with a plan that fits you. Find Buxme on the App Store."]),
 ("goal-reminder","goals","Remember your savings goal",[
 "What are you working toward with the money you're saving?",
 "Check your goal and make space for it in your own budget.",
 "Buxme helps you organize goals alongside your everyday expenses.",
 "Keep the bigger picture in view. Find Buxme on the App Store."]),
 ('payday-buffer', 'payday', 'Payday buffer', ['Before you plan your payday, check what needs to stay in your account.', 'Make room for the bills that arrive before your next check.', 'Buxme helps organize your income and bills in one place.', 'Review your plan in Buxme. Find it on the App Store.']),
 ('weekend-plan', 'spending', 'Weekend spending plan', ['Weekend plans feel better when you know what you can spend.', 'Check your budget before choosing what to do this weekend.', 'Buxme helps organize your transactions and spending categories.', 'Make a plan that fits you. Find Buxme on the App Store.']),
 ('bill-date-check', 'bills', 'Check due dates', ['Do your bills and paydays line up the way you expect?', 'Review the dates of your next few payments and income deposits.', 'Use Buxme to organize upcoming bills and income.', 'See what is coming up. Find Buxme on the App Store.']),
 ('goal-priority', 'goals', 'Choose a goal priority', ['Trying to save for several things at once can feel complicated.', 'Pick the goal you want to focus on and review its progress.', 'Buxme keeps your savings goals and budget together.', 'Choose your next step. Find Buxme on the App Store.']),
 ('income-change', 'payday', 'Update an income plan', ['Has your paycheck changed since your last budget check?', 'Update your income plan before deciding what to spend.', 'Buxme helps you keep income and expenses organized.', 'Review your numbers in Buxme. Find it on the App Store.']),
 ('daily-check', 'spending', 'Daily transaction check', ['Take a minute to look at your recent transactions.', 'Check the spending categories and spot anything you forgot to plan.', 'Buxme helps you review transactions and your budget.', 'Make time for your money. Find Buxme on the App Store.']),
 ('recurring-date', 'bills', 'Recurring payment dates', ['Recurring payments can land on different days of the month.', 'Review the next payment dates before planning a purchase.', 'Buxme helps keep your bills and spending organized.', 'Look ahead with Buxme. Find it on the App Store.']),
 ('goal-milestones', 'goals', 'Savings milestones', ['A savings goal can feel more manageable with smaller milestones.', 'Check your progress against the goal you set for yourself.', 'Organize your goals and everyday budget in Buxme.', 'Track the next milestone. Find Buxme on the App Store.']),
 ('payday-review', 'payday', 'Review last payday', ['Before the next paycheck arrives, review your last one.', 'Check your transactions and see how your planned expenses worked out.', 'Buxme brings your income and budget together.', 'Plan your next payday. Find Buxme on the App Store.']),
 ('category-check', 'spending', 'Check one category', ['Try a focused money check-in with just one spending category.', 'Compare what you planned with the transactions you recorded.', 'Buxme helps you review your budget by category.', 'Review a category today. Find Buxme on the App Store.']),
 ('month-ahead', 'bills', 'Look ahead one month', ["The next month may include bills you haven't thought about yet.", 'Check upcoming payment dates alongside your expected income.', 'Use Buxme to organize bills, income and spending.', 'Get a clearer view with Buxme. Find it on the App Store.']),
 ('goal-review-day', 'goals', 'Pick a goal review day', ['A regular savings check-in helps you see how your goal is going.', 'Choose a day to review your progress and adjust your own plans.', 'Buxme keeps goals alongside your everyday budget.', 'Make room for your goals. Find Buxme on the App Store.']),
 ('extra-income', 'payday', 'Plan an extra payday', ['If extra income comes in, pause before deciding where it goes.', 'Look at upcoming bills and your savings goals first.', 'Buxme helps you organize your income, expenses and goals.', 'Make a plan in Buxme. Find it on the App Store.']),
 ('unplanned-spend', 'spending', 'Unplanned expenses', ['Unexpected spending happens, even when you have a budget.', 'Review the transaction and decide how it fits your current plan.', 'Buxme helps you keep spending and budget information together.', 'Check in with your budget. Find Buxme on the App Store.']),
 ('bill-review', 'bills', 'Review your regular bills', ['When did you last look at your regular monthly bills?', 'Check their amounts and dates against your current budget.', 'Buxme helps organize your bills and income in one place.', 'Keep track with Buxme. Find it on the App Store.']),
 ('goal-adjustment', 'goals', 'Adjust a savings goal', ['Your savings plans may change when your expenses change.', 'Review your goal and decide what fits your current budget.', 'Buxme helps you organize savings goals and everyday spending.', 'Keep your plan current. Find Buxme on the App Store.']),
]
CTA="https://apps.apple.com/app/id6799452001"
ACTIVE={"queued","rendering","review_required","interrupted_review","draft_prepared","awaiting_approval","submission_uncertain"}

def slot_time(slot):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}-(am|pm)",slot): raise ValueError("Invalid slot")
    return datetime.fromisoformat(slot[:10]).replace(hour=8 if slot.endswith("am") else 16)
def upcoming(local):
    return [f"{(local+timedelta(days=d)).date().isoformat()}-{p}" for d in (0,1)
            for p in ("am","pm") if slot_time(f"{(local+timedelta(days=d)).date().isoformat()}-{p}")>local][:2]
def past_slot(slot, local):
    return slot_time(slot)<=local
def fingerprint(cues):
    return hashlib.sha256(" ".join(" ".join(cues).lower().split()).encode()).hexdigest()

def feedback_scores(jobs, snapshots):
    # Only comparable, owner-verified published jobs; no missing-as-zero.
    mapped={j.get("platform_post_id"):j.get("category") for j in jobs
            if j.get("state")=="published" and j.get("platform")=="INSTAGRAM" and j.get("platform_post_id")}
    latest={}
    if not isinstance(snapshots,list): return {}
    for s in snapshots:
        if not isinstance(s,dict): continue
        pid=s.get("platform_post_id")
        if pid not in mapped or s.get("platform")!="INSTAGRAM": continue
        age=s.get("age_hours"); views=s.get("views"); interactions=s.get("interactions")
        if not all(type(x) in (int,float) for x in (age,views,interactions)): continue
        if not (48<=age<=72 and 100<=views<=10**9 and 0<=interactions<=10*views): continue
        if pid not in latest or age>latest[pid]["age_hours"]: latest[pid]=s
    buckets={}
    for pid,s in latest.items(): buckets.setdefault(mapped[pid],[]).append(s["interactions"]/s["views"])
    return {cat:median(v) for cat,v in buckets.items() if len(v)>=3}

def select(jobs,snapshots,slot):
    used={j.get("topic_id") for j in jobs}
    hashes={fingerprint(j["cues"]) for j in jobs if isinstance(j.get("cues"),list)}
    history=[j.get("category") for j in sorted(jobs,key=lambda j:j.get("slot","")) if j.get("category")]
    scores=feedback_scores(jobs,snapshots)
    day=slot_time(slot).day
    choices=[t for t in TOPICS if t[0] not in used and fingerprint(t[3]) not in hashes]
    if not choices: return None
    def rank(t):
        ident,cat,_,_=t
        seasonal=1 if (day>=27 and ident=="month-close") or (day<=3 and ident=="new-month-plan") else 0
        diversity=int(not history or cat!=history[-1])
        # Favor exploration over overfitting sparse observations.
        return (diversity,seasonal,scores.get(cat,0),-history.count(cat),-TOPICS.index(t))
    ident,cat,concept,cues=max(choices,key=rank)
    return dict(topic_id=ident,category=cat,concept=concept,cues=cues,
        planner="local-editorial-v1",selection_basis="comparable verified feedback" if scores else "editorial diversity and calendar",
        feedback_categories=sorted(scores),caption=f"{cues[0]} {cues[1]} {cues[2]} Download Buxme: {CTA} #Buxme #Budgeting #MoneyPlanning",
        content_fingerprint=fingerprint(cues))

def draft_brief(job):
    return dict(slot=job["slot"],topic=job["concept"],caption=job["caption"],video=job["preview"],sha256=job["sha256"],
        state="private_review",not_uploaded=True,publish_ready=False,quoted_cost=None,
        destination_candidates=[{"platform":"INSTAGRAM","account":"buxmeapp","ai_disclosure":True},{"platform":"TIKTOK","account":"Buxme","creator_settings_confirmation_required":True}],
        planned_slot_et=job["slot"],requires=["visual and audible review","provider draft and cost readback","exact creator approval"],
        music="none",paid_api_calls=0)
