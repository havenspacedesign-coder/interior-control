// Stored case learning records, separate from the verified analysis documents.
export const LEARNING_SCHEMA={
  version:1,
  analysisRun:{caseId:'',sourceRevision:0,sourceFileIds:[],status:'not_enabled',summary:null,startedBy:null,startedAt:null,completedAt:null},
  question:{caseId:'',batch:1,position:0,topicKey:'',category:'design',originalQuestion:'',status:'pending',
    background:null,intent:null,sourcePage:null,sourceAnswerRevisionId:null,skippedAt:null,skippedBy:null,
    sources:[],sourceFiles:[],sourceRunId:null,sourceRevision:0,createdAt:null,updatedAt:null,
    mainAnswer:null,answerRevisionId:null,answeredBy:null,answeredAt:null,scope:'case',conditions:null,sharingSuggestion:null},
  answerRevision:{caseId:'',questionId:'',previousRevisionId:null,answer:'',actorUid:'',createdAt:null},
  knowledge:{kind:'administrator_answer',scope:'case',caseId:null,conditions:null,sourceFiles:[],sourceQuestionIds:[],
    sourceAnswerRevisionId:null,content:'',confirmation:'inferred',sourceCaseDeleted:false,sourceRevision:0}
};
