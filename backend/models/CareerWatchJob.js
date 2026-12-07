const mongoose=require('mongoose');
const schema=new mongoose.Schema({userId:{type:mongoose.Schema.Types.ObjectId,required:true},company:String,domain:String,url:{type:String,required:true},title:String,location:String,locationRegion:{type:String,default:'unknown'},locationPriority:{type:Number,default:0},companyRegion:String,description:String,sourceType:String,eligibility:{type:String,enum:['eligible','needs_review','excluded']},eligibilityReason:String,track:String,experienceEvidence:String,roleFamily:String,profileMatch:Boolean,appliedAt:Date,employmentType:String,graduationFit:String,remoteEligibility:String,sponsorship:String,evidence:mongoose.Schema.Types.Mixed,salaryEvidence:mongoose.Schema.Types.Mixed,applyUrl:String,requisitionKey:String,validThrough:Date,closedAt:Date,boardMissingSince:Date,salaryStatus:{type:String,default:'unverified'},firstSeenAt:{type:Date,default:Date.now},lastSeenAt:Date},{timestamps:true});
schema.add({
  manualSavedAt: Date,
  manualSourceUrl: String,
  manualSourceKind: String,
  applicationQueue: {
    state: { type: String, enum: ['queued', 'preparing', 'ready', 'manual_needed'] },
    queuedAt: Date,
    attemptId: String,
    leaseUntil: Date,
    lastAttemptAt: Date,
    reason: String,
    filledCount: Number,
    reviewCount: Number
  },
  team: String,
  contactResearch: {
    fingerprint: String,
    taskId: mongoose.Schema.Types.ObjectId,
    employerDomain: String,
    pendingAt: Date
  }
});
schema.index({userId:1,'contactResearch.pendingAt':1,'contactResearch.taskId':1});
schema.index({userId:1,'applicationQueue.state':1,'applicationQueue.queuedAt':1});
schema.index({userId:1,url:1},{unique:true});schema.index({userId:1,eligibility:1,firstSeenAt:-1});
schema.index({userId:1,requisitionKey:1},{unique:true,partialFilterExpression:{requisitionKey:{$type:'string'}}});
module.exports=mongoose.model('CareerWatchJob',schema);
