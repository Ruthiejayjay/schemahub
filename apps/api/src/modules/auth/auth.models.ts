import { Field, ID, InputType, Int, ObjectType } from "@nestjs/graphql";

@ObjectType("User")
export class UserModel {
  @Field(() => ID)
  id: string;

  @Field()
  email: string;

  @Field()
  name: string;

  @Field()
  createdAt: Date;

  @Field()
  updatedAt: Date;
}

@ObjectType()
export class AuthPayload {
  @Field()
  accessToken: string;

  @Field(() => Int)
  expiresInSeconds: number;

  @Field(() => UserModel)
  user: UserModel;
}

@InputType()
export class RegisterInput {
  @Field()
  email: string;

  @Field()
  name: string;

  @Field()
  password: string;
}

@InputType()
export class LoginInput {
  @Field()
  email: string;

  @Field()
  password: string;
}
